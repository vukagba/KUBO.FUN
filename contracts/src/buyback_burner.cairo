use starknet::{ContractAddress, get_caller_address, get_contract_address};
use ekubo::interfaces::core::{ICoreDispatcher, ICoreDispatcherTrait, ILocker, SwapParameters};
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use ekubo::components::util::{call_core_with_callback, consume_callback_data, handle_delta, serialize};
use ekubo::math::ticks::{max_sqrt_ratio, tick_to_sqrt_ratio};
use ekubo::math::muldiv::muldiv;
use ekubo::types::i129::i129;
use ekubo::types::keys::PoolKey;

const KUBO_POOL_FEE_1_PERCENT: u128 = 3402823669209384634633746074317682114;
const Q128: u256 = 0x100000000000000000000000000000000;
const BUYBACK_MIN_OUTPUT_BPS: u256 = 9_500;

#[derive(Copy, Drop, Serde)]
struct BuybackData {
    pool_key: PoolKey,
    amount: u128,
    sqrt_ratio: u256,
    recipient: ContractAddress,
}

#[derive(Copy, Drop, Serde)]
struct BuybackResult {
    token_bought: u128,
    quote_spent: u128,
}

#[starknet::interface]
pub trait IKuboBuybackBurner<TContractState> {
    fn queue_buyback(
        ref self: TContractState,
        quote_token: ContractAddress,
        launch_token: ContractAddress,
        amount: u128,
    );
    fn execute_buyback(
        ref self: TContractState,
        quote_token: ContractAddress,
        launch_token: ContractAddress,
    ) -> u128;
    fn execute_buyback_chunk(
        ref self: TContractState,
        quote_token: ContractAddress,
        launch_token: ContractAddress,
        max_quote_amount: u128,
    ) -> u128;
    fn get_pending_buyback(
        self: @TContractState,
        quote_token: ContractAddress,
        launch_token: ContractAddress,
    ) -> u128;
}

#[starknet::interface]
pub trait IKuboPositionCustodyBurn<TContractState> {
    fn burn_buyback_tokens(ref self: TContractState, token: ContractAddress, amount: u128);
}

#[starknet::interface]
pub trait IKuboTwapExtension<TContractState> {
    fn get_average_tick_over_last(self: @TContractState, pool_key: PoolKey) -> i129;
}

#[starknet::contract]
pub mod KuboBuybackBurner {
    use core::num::traits::Zero;
    use core::option::OptionTrait;
    use core::traits::TryInto;
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess, StoragePointerWriteAccess};
    use super::{
        BuybackData, BuybackResult, ContractAddress, ICoreDispatcher, ICoreDispatcherTrait,
        IERC20Dispatcher, IERC20DispatcherTrait, IKuboBuybackBurner,
        IKuboPositionCustodyBurnDispatcher, IKuboPositionCustodyBurnDispatcherTrait,
        IKuboTwapExtensionDispatcher, IKuboTwapExtensionDispatcherTrait,
        ILocker, KUBO_POOL_FEE_1_PERCENT, Q128, BUYBACK_MIN_OUTPUT_BPS, SwapParameters,
        call_core_with_callback, consume_callback_data, get_caller_address,
        get_contract_address, handle_delta, i129, max_sqrt_ratio, tick_to_sqrt_ratio, muldiv, serialize, PoolKey,
    };

    #[storage]
    pub struct Storage {
        owner: ContractAddress,
        custody: ContractAddress,
        core: ICoreDispatcher,
        twap_extension: ContractAddress,
        pending: Map<(ContractAddress, ContractAddress), u128>,
        total_pending_by_quote: Map<ContractAddress, u128>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        BuybackQueued: BuybackQueued,
        BuybackExecuted: BuybackExecuted,
    }

    #[derive(Drop, starknet::Event)]
    pub struct BuybackQueued {
        quote_token: ContractAddress,
        launch_token: ContractAddress,
        amount: u128,
        pending_total: u128,
    }

    #[derive(Drop, starknet::Event)]
    pub struct BuybackExecuted {
        quote_token: ContractAddress,
        launch_token: ContractAddress,
        quote_spent: u128,
        token_burned: u128,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        custody: ContractAddress,
        core: ContractAddress,
        twap_extension: ContractAddress,
    ) {
        assert(!owner.is_zero(), 'OWNER_ZERO');
        assert(!custody.is_zero(), 'CUSTODY_ZERO');
        assert(!core.is_zero(), 'CORE_ZERO');
        assert(!twap_extension.is_zero(), 'TWAP_EXTENSION_ZERO');
        self.owner.write(owner);
        self.custody.write(custody);
        self.core.write(ICoreDispatcher { contract_address: core });
        self.twap_extension.write(twap_extension);
    }

    #[abi(embed_v0)]
    impl BuybackBurnerImpl of IKuboBuybackBurner<ContractState> {
        fn queue_buyback(
            ref self: ContractState,
            quote_token: ContractAddress,
            launch_token: ContractAddress,
            amount: u128,
        ) {
            assert(get_caller_address() == self.custody.read(), 'ONLY_CUSTODY');
            assert(!quote_token.is_zero() && !launch_token.is_zero(), 'TOKEN_ZERO');
            assert(quote_token != launch_token && amount > 0, 'INVALID_BUYBACK');
            let key = (quote_token, launch_token);
            let next = self.pending.read(key) + amount;
            let total_next = self.total_pending_by_quote.read(quote_token) + amount;
            let balance = IERC20Dispatcher { contract_address: quote_token }
                .balanceOf(get_contract_address());
            // Pending quote is shared across all launches using this quote
            // asset, so reserve the aggregate amount rather than only this pair.
            assert(balance >= total_next.into(), 'BUYBACK_FUNDS_MISSING');
            self.pending.write(key, next);
            self.total_pending_by_quote.write(quote_token, total_next);
            self.emit(BuybackQueued {
                quote_token,
                launch_token,
                amount,
                pending_total: next,
            });
        }

        fn execute_buyback(
            ref self: ContractState,
            quote_token: ContractAddress,
            launch_token: ContractAddress,
        ) -> u128 {
            let key = (quote_token, launch_token);
            let amount = self.pending.read(key);
            assert(amount > 0, 'NO_PENDING_BUYBACK');

            let pool_key = PoolKey {
                token0: launch_token,
                token1: quote_token,
                fee: KUBO_POOL_FEE_1_PERCENT,
                tick_spacing: 1,
                extension: self.twap_extension.read(),
            };
            let twap_tick = IKuboTwapExtensionDispatcher {
                contract_address: self.twap_extension.read(),
            }.get_average_tick_over_last(pool_key);
            let sqrt_ratio = tick_to_sqrt_ratio(twap_tick);
            assert(sqrt_ratio > 0, 'TWAP_PRICE_UNAVAILABLE');
            let core = self.core.read();
            let data = BuybackData {
                pool_key,
                amount,
                sqrt_ratio,
                recipient: self.custody.read(),
            };
            let result: BuybackResult = call_core_with_callback(core, @data);
            assert(result.quote_spent > 0 && result.token_bought > 0, 'BUYBACK_NO_EXECUTION');
            assert(result.quote_spent <= amount, 'BUYBACK_OVERSPENT');

            IKuboPositionCustodyBurnDispatcher { contract_address: self.custody.read() }
                .burn_buyback_tokens(launch_token, result.token_bought);
            self.pending.write(key, amount - result.quote_spent);
            self.total_pending_by_quote.write(
                quote_token,
                self.total_pending_by_quote.read(quote_token) - result.quote_spent,
            );
            self.emit(BuybackExecuted {
                quote_token,
                launch_token,
                quote_spent: result.quote_spent,
                token_burned: result.token_bought,
            });
            result.token_bought
        }

        fn execute_buyback_chunk(
            ref self: ContractState,
            quote_token: ContractAddress,
            launch_token: ContractAddress,
            max_quote_amount: u128,
        ) -> u128 {
            let key = (quote_token, launch_token);
            let pending = self.pending.read(key);
            assert(pending > 0, 'NO_PENDING_BUYBACK');
            assert(max_quote_amount > 0, 'BUYBACK_CHUNK_ZERO');
            let amount = if max_quote_amount < pending { max_quote_amount } else { pending };

            let pool_key = PoolKey {
                token0: launch_token,
                token1: quote_token,
                fee: KUBO_POOL_FEE_1_PERCENT,
                tick_spacing: 1,
                extension: self.twap_extension.read(),
            };
            let twap_tick = IKuboTwapExtensionDispatcher {
                contract_address: self.twap_extension.read(),
            }.get_average_tick_over_last(pool_key);
            let sqrt_ratio = tick_to_sqrt_ratio(twap_tick);
            assert(sqrt_ratio > 0, 'TWAP_PRICE_UNAVAILABLE');
            let core = self.core.read();
            let data = BuybackData {
                pool_key,
                amount,
                sqrt_ratio,
                recipient: self.custody.read(),
            };
            let result: BuybackResult = call_core_with_callback(core, @data);
            assert(result.quote_spent > 0 && result.token_bought > 0, 'BUYBACK_NO_EXECUTION');
            assert(result.quote_spent <= amount, 'BUYBACK_OVERSPENT');

            IKuboPositionCustodyBurnDispatcher { contract_address: self.custody.read() }
                .burn_buyback_tokens(launch_token, result.token_bought);
            self.pending.write(key, pending - result.quote_spent);
            self.total_pending_by_quote.write(
                quote_token,
                self.total_pending_by_quote.read(quote_token) - result.quote_spent,
            );
            self.emit(BuybackExecuted {
                quote_token,
                launch_token,
                quote_spent: result.quote_spent,
                token_burned: result.token_bought,
            });
            result.token_bought
        }

        fn get_pending_buyback(
            self: @ContractState,
            quote_token: ContractAddress,
            launch_token: ContractAddress,
        ) -> u128 {
            self.pending.read((quote_token, launch_token))
        }
    }

    #[abi(embed_v0)]
    impl ILockerImpl of ILocker<ContractState> {
        fn locked(ref self: ContractState, id: u32, data: Span<felt252>) -> Span<felt252> {
            let core = self.core.read();
            let request: BuybackData = consume_callback_data(core, data);
            let delta = core.swap(
                request.pool_key,
                SwapParameters {
                    amount: i129 { mag: request.amount, sign: false },
                    is_token1: true,
                    sqrt_ratio_limit: max_sqrt_ratio(),
                    skip_ahead: 0,
                },
            );
            assert(!delta.amount1.sign && delta.amount1.mag > 0, 'QUOTE_NOT_SPENT');
            let expected_part = muldiv(delta.amount1.mag.into(), Q128, request.sqrt_ratio, false)
                .expect('BUYBACK_PRICE_MATH');
            let expected_output = muldiv(expected_part, Q128, request.sqrt_ratio, false)
                .expect('BUYBACK_PRICE_MATH');
            let min_part: u128 = muldiv(expected_output, BUYBACK_MIN_OUTPUT_BPS, 10_000_u256, false)
                .expect('BUYBACK_MIN_OUTPUT')
                .try_into()
                .expect('BUYBACK_MIN_OUTPUT_OVERFLOW');
            assert(delta.amount0.sign && delta.amount0.mag >= min_part, 'BUYBACK_MIN_OUTPUT_NOT_MET');
            handle_delta(core, request.pool_key.token1, delta.amount1, get_contract_address());
            handle_delta(core, request.pool_key.token0, delta.amount0, request.recipient);
            let result = BuybackResult {
                token_bought: delta.amount0.mag,
                quote_spent: delta.amount1.mag,
            };
            serialize(@result).span()
        }
    }
}
