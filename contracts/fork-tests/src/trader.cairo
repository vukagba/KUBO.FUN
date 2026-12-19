use starknet::{ContractAddress, get_contract_address};
use ekubo::components::util::{call_core_with_callback, consume_callback_data, handle_delta, serialize};
use ekubo::interfaces::core::{ICoreDispatcher, ICoreDispatcherTrait, ILocker, SwapParameters};
use ekubo::math::ticks::max_sqrt_ratio;
use ekubo::types::i129::i129;
use ekubo::types::keys::PoolKey;

#[derive(Copy, Drop, Serde)]
struct TradeRequest {
    pool_key: PoolKey,
    quote_amount: u128,
    recipient: ContractAddress,
    is_token1: bool,
}

#[derive(Copy, Drop, Serde)]
struct TradeResult {
    token_bought: u128,
    quote_spent: u128,
}

#[starknet::interface]
pub trait IKuboForkTrader<TContractState> {
    fn buy(
        ref self: TContractState,
        pool_key: PoolKey,
        quote_amount: u128,
        recipient: ContractAddress,
    ) -> (u128, u128);
    fn sell(
        ref self: TContractState,
        pool_key: PoolKey,
        token_amount: u128,
        recipient: ContractAddress,
    ) -> (u128, u128);
}

#[starknet::contract]
pub mod KuboForkTrader {
    use core::num::traits::Zero;
    use super::{
        ContractAddress, ICoreDispatcher, ICoreDispatcherTrait, ILocker,
        IKuboForkTrader, SwapParameters, TradeRequest, TradeResult,
        call_core_with_callback, consume_callback_data,
        get_contract_address, handle_delta, i129, max_sqrt_ratio, serialize,
    };
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};

    #[storage]
    pub struct Storage {
        core: ICoreDispatcher,
    }

    #[constructor]
    fn constructor(ref self: ContractState, core: ContractAddress) {
        self.core.write(ICoreDispatcher { contract_address: core });
    }

    #[abi(embed_v0)]
    impl KuboForkTraderImpl of IKuboForkTrader<ContractState> {
        fn buy(
            ref self: ContractState,
            pool_key: super::PoolKey,
            quote_amount: u128,
            recipient: ContractAddress,
        ) -> (u128, u128) {
            assert(quote_amount > 0, 'QUOTE_AMOUNT_ZERO');
            assert(!recipient.is_zero(), 'RECIPIENT_ZERO');
            let request = TradeRequest { pool_key, quote_amount, recipient, is_token1: true };
            let result: TradeResult = call_core_with_callback(self.core.read(), @request);
            (result.token_bought, result.quote_spent)
        }

        fn sell(
            ref self: ContractState,
            pool_key: super::PoolKey,
            token_amount: u128,
            recipient: ContractAddress,
        ) -> (u128, u128) {
            assert(token_amount > 0, 'TOKEN_AMOUNT_ZERO');
            assert(!recipient.is_zero(), 'RECIPIENT_ZERO');
            let request = TradeRequest { pool_key, quote_amount: token_amount, recipient, is_token1: false };
            let result: TradeResult = call_core_with_callback(self.core.read(), @request);
            (result.token_bought, result.quote_spent)
        }
    }

    #[abi(embed_v0)]
    impl ILockerImpl of ILocker<ContractState> {
        fn locked(
            ref self: ContractState,
            id: u32,
            data: Span<felt252>,
        ) -> Span<felt252> {
            let core = self.core.read();
            let request: TradeRequest = consume_callback_data(core, data);
            let lower_limit = super::i129 { mag: ekubo::math::ticks::max_tick().mag, sign: true };
            let sqrt_limit = if request.is_token1 { max_sqrt_ratio() } else {
                ekubo::math::ticks::tick_to_sqrt_ratio(lower_limit)
            };
            let delta = core.swap(
                request.pool_key,
                SwapParameters {
                    amount: i129 { mag: request.quote_amount, sign: false },
                    is_token1: request.is_token1,
                    sqrt_ratio_limit: sqrt_limit,
                    skip_ahead: 0,
                },
            );
            if request.is_token1 {
                assert(delta.amount1.mag > 0 && !delta.amount1.sign, 'QUOTE_NOT_SPENT');
                assert(delta.amount0.mag > 0 && delta.amount0.sign, 'TOKEN_NOT_BOUGHT');
            } else {
                assert(delta.amount0.mag > 0 && !delta.amount0.sign, 'TOKEN_NOT_SOLD');
                assert(delta.amount1.mag > 0 && delta.amount1.sign, 'QUOTE_NOT_RECEIVED');
            }
            if request.is_token1 {
                handle_delta(core, request.pool_key.token1, delta.amount1, get_contract_address());
                handle_delta(core, request.pool_key.token0, delta.amount0, request.recipient);
            } else {
                handle_delta(core, request.pool_key.token0, delta.amount0, get_contract_address());
                handle_delta(core, request.pool_key.token1, delta.amount1, request.recipient);
            }
            let result = TradeResult {
                token_bought: if request.is_token1 { delta.amount0.mag } else { delta.amount1.mag },
                quote_spent: if request.is_token1 { delta.amount1.mag } else { delta.amount0.mag },
            };
            serialize(@result).span()
        }
    }
}
