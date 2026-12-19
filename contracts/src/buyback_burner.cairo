use starknet::{ContractAddress, get_caller_address, get_contract_address};
use ekubo::interfaces::core::{ICoreDispatcher, ICoreDispatcherTrait, ILocker};
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use ekubo::components::util::{call_core_with_callback, consume_callback_data, handle_delta, serialize};
use ekubo::math::ticks::max_sqrt_ratio;
use ekubo::types::i129::i129;
use ekubo::types::keys::PoolKey;
use ekubo::interfaces::core::SwapParameters;

const KUBO_POOL_FEE_1_PERCENT: u128 = 3402823669209384634633746074317682114;

#[derive(Copy, Drop, Serde)]
struct BuybackData {
    pool_key: PoolKey,
    amount: u128,
    recipient: ContractAddress,
}

#[starknet::interface]
pub trait IKuboBuybackBurner<TContractState> {
    fn buyback_and_burn(
        ref self: TContractState,
        quote_token: ContractAddress,
        launch_token: ContractAddress,
        amount: u128,
    ) -> u128;
}

#[starknet::contract]
pub mod KuboBuybackBurner {
    use super::{
        BuybackData, ContractAddress, ICoreDispatcher, ICoreDispatcherTrait, IERC20Dispatcher,
        IERC20DispatcherTrait, IKuboBuybackBurner, ILocker, KUBO_POOL_FEE_1_PERCENT,
        SwapParameters, call_core_with_callback, consume_callback_data, get_caller_address,
        get_contract_address, handle_delta, i129, max_sqrt_ratio, serialize, PoolKey,
    };
    use core::num::traits::Zero;

    #[storage]
    pub struct Storage {
        owner: ContractAddress,
        custody: ContractAddress,
        core: ICoreDispatcher,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        custody: ContractAddress,
        core: ContractAddress,
    ) {
        assert(!owner.is_zero(), 'OWNER_ZERO');
        assert(!custody.is_zero(), 'CUSTODY_ZERO');
        assert(!core.is_zero(), 'CORE_ZERO');
        self.owner.write(owner);
        self.custody.write(custody);
        self.core.write(ICoreDispatcher { contract_address: core });
    }

    #[abi(embed_v0)]
    impl BuybackBurnerImpl of IKuboBuybackBurner<ContractState> {
        fn buyback_and_burn(
            ref self: ContractState,
            quote_token: ContractAddress,
            launch_token: ContractAddress,
            amount: u128,
        ) -> u128 {
            assert(get_caller_address() == self.custody.read(), 'ONLY_CUSTODY');
            assert(!quote_token.is_zero() && !launch_token.is_zero(), 'TOKEN_ZERO');
            assert(quote_token != launch_token && amount > 0, 'INVALID_BUYBACK');
            let pool_key = PoolKey {
                token0: launch_token,
                token1: quote_token,
                fee: KUBO_POOL_FEE_1_PERCENT,
                tick_spacing: 1,
                extension: 0.try_into().unwrap(),
            };
            let data = BuybackData {
                pool_key,
                amount,
                recipient: self.custody.read(),
            };
            let core = self.core.read();
            let bought: u128 = call_core_with_callback(core, @data);
            assert(bought > 0, 'NO_BUYBACK_OUTPUT');
            bought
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
            assert(delta.amount0.sign && delta.amount0.mag > 0, 'NO_TOKEN_OUTPUT');
            handle_delta(core, request.pool_key.token1, delta.amount1, get_contract_address());
            handle_delta(core, request.pool_key.token0, delta.amount0, request.recipient);
            serialize(@delta.amount0.mag).span()
        }
    }
}
