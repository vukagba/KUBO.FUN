use starknet::{
    ContractAddress, get_block_timestamp, get_caller_address, get_contract_address,
};
use ekubo::interfaces::core::{ICoreDispatcher, ICoreDispatcherTrait, ILocker, SwapParameters};
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use ekubo::interfaces::router::Swap;
use ekubo::types::keys::PoolKey;
use ekubo::components::util::{
    call_core_with_callback, consume_callback_data, handle_delta, serialize,
};
use ekubo::math::muldiv::muldiv;
use ekubo::math::swap::is_price_increasing;
use ekubo::math::ticks::{max_sqrt_ratio, min_sqrt_ratio};
use ekubo::types::i129::i129;

const KUBOFUN_ADMIN: felt252 = 0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066;
const KUBO_TOKEN: felt252 = 0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4;
const KUBO_THRESHOLD: u256 = 1_000_000_000_000_000_000_000_000;

// Mainnet-only constants. Constructor callers cannot redirect fees or choose
// a different Core contract.
const KUBOFUN_TREASURY: felt252 =
    0x01190c9b2a84d7cca6ff8acedccf05f9a3d0132cf550e752a3d3b857bab0f9aa;
const EKUBO_CORE: felt252 =
    0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b;
const SERVICE_FEE_BPS: u128 = 50;
const BPS_DENOMINATOR: u256 = 10_000;

#[derive(Drop, Serde)]
struct VaultSwapRequest {
    routes: Array<Swap>,
    input_token: ContractAddress,
    output_token: ContractAddress,
    net_input: u128,
}

#[derive(Copy, Drop, Serde)]
struct VaultSwapResult {
    input_spent: u128,
    output_received: u128,
}

#[starknet::interface]
pub trait IRestrictedChildAccount<TContractState> {
    fn withdraw(ref self: TContractState, token: ContractAddress, amount: u128);
    fn execute_trade(
        ref self: TContractState,
        input_token: ContractAddress,
        output_token: ContractAddress,
        gross_input: u128,
        min_output: u128,
        deadline: u64,
        routes: Array<Swap>,
    ) -> u128;
    fn get_owner(self: @TContractState) -> ContractAddress;
    fn get_treasury(self: @TContractState) -> ContractAddress;
    fn get_manager(self: @TContractState) -> ContractAddress;
    fn set_session(ref self: TContractState, public_key: felt252, expires_at: u64);
    fn revoke_session(ref self: TContractState);
    fn set_token_allowed(ref self: TContractState, token: ContractAddress, allowed: bool, max_per_trade: u128, daily_limit: u128);
    fn get_token_policy(self: @TContractState, token: ContractAddress) -> (bool, u128, u128);
    fn set_pool_allowed(ref self: TContractState, pool_key: PoolKey, allowed: bool);
    fn get_pool_allowed(self: @TContractState, pool_key: PoolKey) -> bool;
    fn get_session_public_key(self: @TContractState) -> felt252;
    fn get_session_expiry(self: @TContractState) -> u64;
    fn get_wallet_id(self: @TContractState) -> u32;
    fn get_tier_wallet_id(self: @TContractState) -> u32;
}

#[starknet::contract(account)]
pub mod RestrictedChildAccount {
    use starknet::account::Call;
    use core::array::{ArrayTrait, SpanTrait};
    use core::num::traits::Zero;
    use core::option::OptionTrait;
    use core::traits::TryInto;
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess, StoragePointerWriteAccess};
    use starknet::syscalls::call_contract_syscall;
    use starknet::SyscallResultTrait;
    use core::ecdsa::check_ecdsa_signature;
    use crate::session_policy::{daily_spend_is_within_limit, is_only_self_trade_call, trade_is_within_policy};
    use super::{
        call_core_with_callback, consume_callback_data, get_block_timestamp,
        get_caller_address, get_contract_address, handle_delta, i129,
        is_price_increasing, max_sqrt_ratio, min_sqrt_ratio, muldiv,
        serialize, ContractAddress, ICoreDispatcher, ICoreDispatcherTrait,
        IERC20Dispatcher, IERC20DispatcherTrait, ILocker, PoolKey, Swap, SwapParameters,
        VaultSwapRequest, VaultSwapResult, IRestrictedChildAccount,
        BPS_DENOMINATOR, EKUBO_CORE, KUBOFUN_TREASURY, SERVICE_FEE_BPS,
        KUBOFUN_ADMIN, KUBO_TOKEN, KUBO_THRESHOLD,
    };

    #[storage]
    pub struct Storage {
        owner: ContractAddress,
        manager: ContractAddress,
        treasury: ContractAddress,
        core: ICoreDispatcher,
        entered: bool,
        wallet_id: u32,
        tier_wallet_id: u32,
        session_public_key: felt252,
        session_expiry: u64,
        max_per_trade: Map<ContractAddress, u128>,
        daily_limit: Map<ContractAddress, u128>,
        spent_today: Map<(ContractAddress, u64), u128>,
        allowed_tokens: Map<ContractAddress, bool>,
        allowed_pools: Map<PoolKey, bool>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        Withdrawn: Withdrawn,
        TradeExecuted: TradeExecuted,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Withdrawn {
        token: ContractAddress,
        amount: u128,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TradeExecuted {
        input_token: ContractAddress,
        output_token: ContractAddress,
        gross_input: u128,
        service_fee: u128,
        net_input: u128,
        output_received: u128,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        manager: ContractAddress,
        wallet_id: u32,
        tier_wallet_id: u32,
        session_public_key: felt252,
        session_expiry: u64,
    ) {
        assert(!owner.is_zero(), 'OWNER_ZERO');
        assert(!manager.is_zero(), 'MANAGER_ZERO');
        assert(get_caller_address() == manager, 'MANAGER_CALLER');
        let treasury: ContractAddress =
            KUBOFUN_TREASURY.try_into().expect('TREASURY_ADDRESS');
        let core_address: ContractAddress =
            EKUBO_CORE.try_into().expect('CORE_ADDRESS');
        self.owner.write(owner);
        self.manager.write(manager);
        self.treasury.write(treasury);
        self.core.write(ICoreDispatcher { contract_address: core_address });
        assert(session_public_key != 0, 'SESSION_KEY_ZERO');
        assert(session_expiry > get_block_timestamp(), 'SESSION_EXPIRY');
        self.wallet_id.write(wallet_id);
        self.tier_wallet_id.write(tier_wallet_id);
        self.session_public_key.write(session_public_key);
        self.session_expiry.write(session_expiry);
        self.entered.write(false);
    }

    fn only_owner(self: @ContractState) {
        assert(get_caller_address() == self.owner.read(), 'ONLY_OWNER');
    }

    fn only_self() {
        assert(get_caller_address() == get_contract_address(), 'ONLY_ACCOUNT');
    }

    fn enter(ref self: ContractState) {
        assert(!self.entered.read(), 'REENTRANCY');
        self.entered.write(true);
    }

    fn exit(ref self: ContractState) {
        self.entered.write(false);
    }

    fn assert_routes_allowed(self: @ContractState, routes: @Array<Swap>) {
        assert(routes.len() > 0, 'NO_ROUTES');
        let swaps = routes.span();
        let mut swap_index: u32 = 0;
        while swap_index < swaps.len() {
            let swap = *swaps.at(swap_index);
            let nodes = swap.route.span();
            assert(nodes.len() > 0, 'EMPTY_ROUTE');
            let mut node_index: u32 = 0;
            while node_index < nodes.len() {
                let node = *nodes.at(node_index);
                assert(self.allowed_pools.read(node.pool_key), 'POOL_NOT_ALLOWED');
                node_index += 1;
            };
            swap_index += 1;
        };
    }

    fn fee_for(gross_input: u128) -> u128 {
        let fee = muldiv(
            gross_input.into(), SERVICE_FEE_BPS.into(), BPS_DENOMINATOR, false,
        ).expect('FEE_MATH');
        fee.try_into().expect('FEE_OVERFLOW')
    }

    #[abi(embed_v0)]
    impl TradingVaultImpl of IRestrictedChildAccount<ContractState> {
        fn withdraw(ref self: ContractState, token: ContractAddress, amount: u128) {
            only_owner(@self);
            assert(!token.is_zero() && amount > 0, 'INVALID_WITHDRAWAL');
            enter(ref self);

            let dispatcher = IERC20Dispatcher { contract_address: token };
            let vault = get_contract_address();
            let owner = self.owner.read();
            let vault_before = dispatcher.balanceOf(vault);
            let owner_before = dispatcher.balanceOf(owner);
            assert(vault_before >= amount.into(), 'INSUFFICIENT_BALANCE');
            assert(dispatcher.transfer(owner, amount.into()), 'WITHDRAW_TRANSFER_FAILED');

            let vault_after = dispatcher.balanceOf(vault);
            let owner_after = dispatcher.balanceOf(owner);
            assert(vault_before - vault_after == amount.into(), 'WITHDRAW_SPEND_MISMATCH');
            assert(owner_after >= owner_before, 'WITHDRAW_RECEIVE_MISMATCH');
            assert(
                owner_after - owner_before == amount.into(),
                'WITHDRAW_TAX_UNSUPPORTED',
            );

            self.emit(Withdrawn { token, amount });
            exit(ref self);
        }

        fn execute_trade(
            ref self: ContractState,
            input_token: ContractAddress,
            output_token: ContractAddress,
            gross_input: u128,
            min_output: u128,
            deadline: u64,
            routes: Array<Swap>,
        ) -> u128 {
            only_self();
            if self.tier_wallet_id.read() > 3 {
                let admin: ContractAddress = KUBOFUN_ADMIN.try_into().expect('ADMIN_ADDRESS');
                if self.owner.read() != admin {
                    let kubo: ContractAddress = KUBO_TOKEN.try_into().expect('KUBO_ADDRESS');
                    let kubo_balance = IERC20Dispatcher { contract_address: kubo }.balanceOf(self.owner.read());
                    assert(kubo_balance >= KUBO_THRESHOLD, 'KUBO_THRESHOLD_REQUIRED');
                };
            };
            assert(self.session_public_key.read() != 0, 'SESSION_REVOKED');
            let now = get_block_timestamp();
            let input_allowed = self.allowed_tokens.read(input_token);
            let output_allowed = self.allowed_tokens.read(output_token);
            let max_per_trade = self.max_per_trade.read(input_token);
            let daily_limit = self.daily_limit.read(input_token);
            assert(max_per_trade > 0 && daily_limit >= max_per_trade, 'TOKEN_LIMITS_NOT_SET');
            assert(!input_token.is_zero() && !output_token.is_zero(), 'TOKEN_ZERO');
            assert(
                trade_is_within_policy(
                    input_allowed,
                    output_allowed,
                    input_token,
                    output_token,
                    gross_input,
                    min_output,
                    deadline,
                    now,
                    self.session_expiry.read(),
                    max_per_trade,
                ),
                'TRADE_POLICY',
            );
            assert(deadline <= now + 300, 'TRADE_DEADLINE_TOO_FAR');
            let day = now / 86_400;
            let spent = self.spent_today.read((input_token, day));
            assert(daily_spend_is_within_limit(spent, gross_input, daily_limit), 'DAILY_LIMIT');
            self.spent_today.write((input_token, day), spent + gross_input);
            assert(!input_token.is_zero() && !output_token.is_zero(), 'TOKEN_ZERO');
            assert(input_token != output_token, 'SAME_TOKEN');
            assert(gross_input > 0 && min_output > 0, 'TRADE_AMOUNT_ZERO');
            assert(deadline >= get_block_timestamp(), 'TRADE_EXPIRED');
            assert_routes_allowed(@self, @routes);
            enter(ref self);

            let service_fee = fee_for(gross_input);
            // Floor rounding is intentional. A trade whose fee rounds to zero
            // is rejected rather than silently trading without the service fee.
            assert(service_fee > 0, 'TRADE_TOO_SMALL_FOR_FEE');
            assert(service_fee < gross_input, 'FEE_EXCEEDS_INPUT');
            let net_input = gross_input - service_fee;

            let input_dispatcher = IERC20Dispatcher { contract_address: input_token };
            let treasury_address = self.treasury.read();
            let treasury_dispatcher = IERC20Dispatcher { contract_address: input_token };
            let vault = get_contract_address();
            let input_before_fee = input_dispatcher.balanceOf(vault);
            let treasury_before_fee = treasury_dispatcher.balanceOf(treasury_address);
            assert(input_before_fee >= gross_input.into(), 'INSUFFICIENT_INPUT_BALANCE');
            assert(
                input_dispatcher.transfer(treasury_address, service_fee.into()),
                'FEE_TRANSFER_FAILED',
            );

            let input_after_fee = input_dispatcher.balanceOf(vault);
            let treasury_after_fee = treasury_dispatcher.balanceOf(treasury_address);
            assert(
                input_before_fee - input_after_fee == service_fee.into(),
                'FEE_SPEND_MISMATCH',
            );
            assert(treasury_after_fee >= treasury_before_fee, 'TREASURY_BALANCE');
            assert(
                treasury_after_fee - treasury_before_fee == service_fee.into(),
                'FEE_RECEIPT_MISMATCH',
            );

            let output_dispatcher = IERC20Dispatcher { contract_address: output_token };
            let output_before = output_dispatcher.balanceOf(vault);
            let request = VaultSwapRequest {
                routes,
                input_token,
                output_token,
                net_input,
            };
            let result: VaultSwapResult =
                call_core_with_callback(self.core.read(), @request);

            assert(result.input_spent == net_input, 'INPUT_NOT_FULLY_SPENT');
            assert(result.output_received >= min_output, 'MIN_OUTPUT_NOT_MET');

            let input_after_swap = input_dispatcher.balanceOf(vault);
            assert(input_after_fee >= input_after_swap, 'INPUT_BALANCE_INCREASED');
            assert(
                input_after_fee - input_after_swap == net_input.into(),
                'INPUT_SPEND_MISMATCH',
            );
            let output_after = output_dispatcher.balanceOf(vault);
            assert(output_after >= output_before, 'OUTPUT_BALANCE_DECREASED');
            assert(
                output_after - output_before >= min_output.into(),
                'NET_OUTPUT_TOO_LOW',
            );
            assert(
                output_after - output_before == result.output_received.into(),
                'OUTPUT_ACCOUNTING',
            );

            self.emit(TradeExecuted {
                input_token,
                output_token,
                gross_input,
                service_fee,
                net_input,
                output_received: result.output_received,
            });
            exit(ref self);
            result.output_received
        }

        fn get_owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn get_treasury(self: @ContractState) -> ContractAddress {
            self.treasury.read()
        }

        fn get_manager(self: @ContractState) -> ContractAddress {
            self.manager.read()
        }

        fn set_session(ref self: ContractState, public_key: felt252, expires_at: u64) {
            only_owner(@self);
            assert(public_key != 0, 'SESSION_KEY_ZERO');
            assert(expires_at > get_block_timestamp(), 'SESSION_EXPIRY');
            self.session_public_key.write(public_key);
            self.session_expiry.write(expires_at);
        }

        fn revoke_session(ref self: ContractState) {
            only_owner(@self);
            self.session_public_key.write(0);
            self.session_expiry.write(0);
        }

        fn set_token_allowed(ref self: ContractState, token: ContractAddress, allowed: bool, max_per_trade: u128, daily_limit: u128) {
            only_owner(@self);
            assert(!token.is_zero(), 'TOKEN_ZERO');
            if allowed {
                assert(max_per_trade > 0 && daily_limit >= max_per_trade, 'TOKEN_LIMITS');
                self.max_per_trade.write(token, max_per_trade);
                self.daily_limit.write(token, daily_limit);
            } else {
                self.max_per_trade.write(token, 0);
                self.daily_limit.write(token, 0);
            };
            self.allowed_tokens.write(token, allowed);
        }

        fn get_token_policy(self: @ContractState, token: ContractAddress) -> (bool, u128, u128) {
            (self.allowed_tokens.read(token), self.max_per_trade.read(token), self.daily_limit.read(token))
        }

        fn set_pool_allowed(ref self: ContractState, pool_key: PoolKey, allowed: bool) {
            only_owner(@self);
            assert(pool_key.token0 < pool_key.token1, 'POOL_TOKEN_ORDER');
            assert(!pool_key.token0.is_zero() && !pool_key.token1.is_zero(), 'POOL_TOKEN_ZERO');
            assert(pool_key.tick_spacing > 0, 'POOL_TICK_SPACING');
            self.allowed_pools.write(pool_key, allowed);
        }

        fn get_pool_allowed(self: @ContractState, pool_key: PoolKey) -> bool {
            self.allowed_pools.read(pool_key)
        }

        fn get_session_public_key(self: @ContractState) -> felt252 {
            self.session_public_key.read()
        }

        fn get_session_expiry(self: @ContractState) -> u64 {
            self.session_expiry.read()
        }

        fn get_wallet_id(self: @ContractState) -> u32 {
            self.wallet_id.read()
        }

        fn get_tier_wallet_id(self: @ContractState) -> u32 {
            self.tier_wallet_id.read()
        }
    }

    #[abi(embed_v0)]
    impl ILockerImpl of ILocker<ContractState> {
        fn locked(ref self: ContractState, id: u32, data: Span<felt252>) -> Span<felt252> {
            // Accept callbacks only during an authorized trade.
            assert(self.entered.read(), 'UNEXPECTED_CALLBACK');
            let core = self.core.read();
            let request: VaultSwapRequest = consume_callback_data(core, data);
            let mut routes = request.routes;
            let output_dispatcher =
                IERC20Dispatcher { contract_address: request.output_token };
            let output_before = output_dispatcher.balanceOf(get_contract_address());
            let mut total_input: u256 = 0;

            while let Option::Some(swap) = routes.pop_front() {
                let mut route = swap.route;
                assert(route.len() > 0, 'EMPTY_ROUTE');
                assert(swap.token_amount.token == request.input_token, 'ROUTE_INPUT_TOKEN');
                assert(!swap.token_amount.amount.sign, 'EXACT_INPUT_REQUIRED');
                assert(swap.token_amount.amount.mag > 0, 'ROUTE_INPUT_ZERO');

                let first_input = swap.token_amount.amount.mag;
                let mut current_token = request.input_token;
                let mut current_amount = swap.token_amount.amount;

                while let Option::Some(node) = route.pop_front() {
                    let is_token1 = if current_token == node.pool_key.token1 {
                        true
                    } else {
                        assert(current_token == node.pool_key.token0, 'ROUTE_TOKEN_MISMATCH');
                        false
                    };

                    let mut sqrt_ratio_limit = node.sqrt_ratio_limit;
                    if sqrt_ratio_limit.is_zero() {
                        sqrt_ratio_limit = if is_price_increasing(false, is_token1) {
                            max_sqrt_ratio()
                        } else {
                            min_sqrt_ratio()
                        };
                    }

                    let delta = core.swap(
                        node.pool_key,
                        SwapParameters {
                            amount: current_amount,
                            is_token1,
                            sqrt_ratio_limit,
                            skip_ahead: node.skip_ahead,
                        },
                    );

                    let (input_delta, output_delta, next_token) = if is_token1 {
                        (delta.amount1, delta.amount0, node.pool_key.token0)
                    } else {
                        (delta.amount0, delta.amount1, node.pool_key.token1)
                    };

                    assert(!input_delta.sign, 'NEGATIVE_INPUT_DELTA');
                    assert(input_delta.mag == current_amount.mag, 'PARTIAL_HOP_INPUT');
                    assert(output_delta.sign && output_delta.mag > 0, 'NO_HOP_OUTPUT');

                    current_token = next_token;
                    current_amount = -output_delta;
                }

                assert(current_token == request.output_token, 'ROUTE_OUTPUT_TOKEN');
                assert(!current_amount.sign && current_amount.mag > 0, 'OUTPUT_DELTA_INVALID');

                handle_delta(
                    core,
                    request.output_token,
                    i129 { mag: current_amount.mag, sign: true },
                    get_contract_address(),
                );
                handle_delta(
                    core,
                    request.input_token,
                    i129 { mag: first_input, sign: false },
                    get_contract_address(),
                );
                total_input += first_input.into();
            }

            assert(total_input == request.net_input.into(), 'SPLIT_INPUT_SUM');

            // Measure the actual tokens received by the vault. This permits an
            // output-side transfer tax only when net received still clears min_output.
            let output_after = output_dispatcher.balanceOf(get_contract_address());
            assert(output_after >= output_before, 'OUTPUT_BALANCE_DECREASED');
            let actual_output: u128 =
                (output_after - output_before).try_into().expect('OUTPUT_OVERFLOW');

            let result = VaultSwapResult {
                input_spent: total_input.try_into().expect('INPUT_SUM_OVERFLOW'),
                output_received: actual_output,
            };
            serialize(@result).span()
        }
    }
    #[abi(embed_v0)]
    impl RestrictedAccountProtocolImpl of starknet::account::AccountContract<ContractState> {
        fn __validate_declare__(self: @ContractState, class_hash: felt252) -> felt252 {
            assert(false, 'DECLARATIONS_DISABLED');
            starknet::VALIDATED
        }

        fn __validate__(ref self: ContractState, calls: Array<Call>) -> felt252 {
            assert(calls.len() == 1, 'ONE_CALL_ONLY');
            let call = *calls.span().at(0);
            assert(
                is_only_self_trade_call(
                    calls.len(),
                    call.to,
                    get_contract_address(),
                    call.selector,
                    selector!("execute_trade"),
                ),
                'TRADE_ONLY',
            );

            let now = get_block_timestamp();
            let public_key = self.session_public_key.read();
            assert(public_key != 0 && now < self.session_expiry.read(), 'SESSION_INACTIVE');

            let mut calldata = call.calldata;
            let input_token: ContractAddress = Serde::deserialize(ref calldata).expect('INPUT_TOKEN');
            let output_token: ContractAddress = Serde::deserialize(ref calldata).expect('OUTPUT_TOKEN');
            let gross_input: u128 = Serde::deserialize(ref calldata).expect('GROSS_INPUT');
            let min_output: u128 = Serde::deserialize(ref calldata).expect('MIN_OUTPUT');
            let deadline: u64 = Serde::deserialize(ref calldata).expect('DEADLINE');
            let input_allowed = self.allowed_tokens.read(input_token);
            let output_allowed = self.allowed_tokens.read(output_token);
            let max_per_trade = self.max_per_trade.read(input_token);
            let daily_limit = self.daily_limit.read(input_token);
            assert(max_per_trade > 0 && daily_limit >= max_per_trade, 'TOKEN_LIMITS_NOT_SET');
            assert(!input_token.is_zero() && !output_token.is_zero(), 'TOKEN_ZERO');
            assert(
                trade_is_within_policy(
                    input_allowed,
                    output_allowed,
                    input_token,
                    output_token,
                    gross_input,
                    min_output,
                    deadline,
                    now,
                    self.session_expiry.read(),
                    max_per_trade,
                ),
                'TRADE_POLICY',
            );
            assert(deadline <= now + 300, 'TRADE_DEADLINE_TOO_FAR');
            let routes: Array<Swap> = Serde::deserialize(ref calldata).expect('ROUTES');
            assert_routes_allowed(@self, @routes);
            assert(calldata.len() == 0, 'TRAILING_CALLDATA');

            let tx_info = starknet::get_tx_info().unbox();
            let tx_version: u256 = tx_info.version.into();
            let query_offset: u256 = 0x100000000000000000000000000000000;
            if tx_version >= query_offset {
                assert(tx_version >= query_offset + 1, 'TX_VERSION');
            } else {
                assert(tx_version >= 1, 'TX_VERSION');
            };
            let signature = tx_info.signature;
            assert(signature.len() == 2, 'SIGNATURE_LENGTH');
            assert(
                check_ecdsa_signature(
                    tx_info.transaction_hash,
                    public_key,
                    *signature.at(0),
                    *signature.at(1),
                ),
                'INVALID_SESSION_SIGNATURE',
            );
            starknet::VALIDATED
        }

        fn __execute__(ref self: ContractState, calls: Array<Call>) -> Array<Span<felt252>> {
            assert(get_caller_address().is_zero(), 'ONLY_OS');
            let tx_info = starknet::get_tx_info().unbox();
            let tx_version: u256 = tx_info.version.into();
            let query_offset: u256 = 0x100000000000000000000000000000000;
            if tx_version >= query_offset {
                assert(tx_version >= query_offset + 1, 'TX_VERSION');
            } else {
                assert(tx_version >= 1, 'TX_VERSION');
            };
            assert(calls.len() == 1, 'ONE_CALL_ONLY');
            let call = *calls.span().at(0);
            assert(call.to == get_contract_address(), 'TARGET_NOT_SELF');
            assert(call.selector == selector!("execute_trade"), 'TRADE_ONLY');
            let result = call_contract_syscall(call.to, call.selector, call.calldata).unwrap_syscall();
            let mut results: Array<Span<felt252>> = array![];
            results.append(result);
            results
        }
    }

}
