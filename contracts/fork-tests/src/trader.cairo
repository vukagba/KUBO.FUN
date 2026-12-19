use starknet::{ContractAddress, get_caller_address, get_contract_address};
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
}

#[starknet::contract]
pub mod KuboForkTrader {
    use super::{
        ContractAddress, ICoreDispatcher, ICoreDispatcherTrait, ILocker,
        IKuboForkTrader, SwapParameters, TradeRequest, TradeResult,
        call_core_with_callback, consume_callback_data, get_caller_address,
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
            let request = TradeRequest { pool_key, quote_amount, recipient };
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
            let delta = core.swap(
                request.pool_key,
                SwapParameters {
                    amount: i129 { mag: request.quote_amount, sign: false },
                    is_token1: true,
                    sqrt_ratio_limit: max_sqrt_ratio(),
                    skip_ahead: 0,
                },
            );
            assert(delta.amount1.mag > 0 && !delta.amount1.sign, 'QUOTE_NOT_SPENT');
            assert(delta.amount0.mag > 0 && delta.amount0.sign, 'TOKEN_NOT_BOUGHT');
            handle_delta(core, request.pool_key.token1, delta.amount1, get_contract_address());
            handle_delta(core, request.pool_key.token0, delta.amount0, request.recipient);
            let result = TradeResult {
                token_bought: delta.amount0.mag,
                quote_spent: delta.amount1.mag,
            };
            serialize(@result).span()
        }
    }
}
