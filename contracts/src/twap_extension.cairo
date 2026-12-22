use core::num::traits::Zero;
use starknet::ContractAddress;
use ekubo::types::i129::i129;
use ekubo::types::keys::PoolKey;

#[starknet::interface]
pub trait IKuboTwapExtension<TContractState> {
    fn set_custody(ref self: TContractState, custody: ContractAddress);
    // Returns the geometric time-weighted average tick over the fixed 30-minute
    // buyback window. The pool must have existed for the entire window.
    fn get_average_tick_over_last(
        self: @TContractState,
        pool_key: PoolKey,
    ) -> i129;
}

#[starknet::contract]
pub mod KuboTwapExtension {
    use core::num::traits::Zero;
    use core::traits::Into;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess, StoragePath, StoragePathEntry,
    };
    use starknet::{
        get_block_timestamp, get_caller_address, get_contract_address, get_execution_info, ContractAddress,
    };
    use ekubo::components::util::check_caller_is_core;
    use ekubo::interfaces::core::{
        ICoreDispatcher, ICoreDispatcherTrait, IExtension, SwapParameters,
        UpdatePositionParameters,
    };
    use ekubo::types::bounds::Bounds;
    use ekubo::types::call_points::CallPoints;
    use ekubo::types::delta::Delta;
    use ekubo::types::i129::i129;
    use ekubo::types::keys::PoolKey;
    use ekubo::types::snapshot::Snapshot;
    use crate::twap_math::{average_tick, interpolate_tick_cumulative, is_price_moving_swap, lower_bound_step, oldest_observation_index, observation_slot, should_record_swap};
    use super::{
        IKuboTwapExtension, KUBO_POOL_FEE_1_PERCENT, BUYBACK_TWAP_PERIOD_SECONDS,
        TWAP_OBSERVATION_CAPACITY, is_authorized_pool_initializer,
    };

    const STARKNET_MAINNET_CHAIN_ID: felt252 = 0x534e5f4d41494e;
    const EKUBO_MAINNET_CORE: felt252 = 0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b;

    #[starknet::storage_node]
    struct PoolState {
        count: u64,
        snapshots: Map<u64, Snapshot>,
    }

    #[storage]
    pub struct Storage {
        factory: ContractAddress,
        custody: ContractAddress,
        core: ICoreDispatcher,
        pool_state: Map<(ContractAddress, ContractAddress), PoolState>,
    }

    #[constructor]
    fn constructor(ref self: ContractState, factory: ContractAddress, core: ContractAddress) {
        assert(
            get_execution_info().unbox().tx_info.chain_id == STARKNET_MAINNET_CHAIN_ID,
            'MAINNET_ONLY',
        );
        assert(!factory.is_zero(), 'FACTORY_ZERO');
        assert(!core.is_zero(), 'CORE_ZERO');
        assert(core.into() == EKUBO_MAINNET_CORE, 'EKUBO_CORE_MISMATCH');
        self.factory.write(factory);
        self.custody.write(Zero::zero());
        self.core.write(ICoreDispatcher { contract_address: core });
        self.core.read().set_call_points(
            CallPoints {
                before_initialize_pool: true,
                after_initialize_pool: true,
                before_swap: true,
                after_swap: false,
                before_update_position: false,
                after_update_position: false,
                before_collect_fees: false,
                after_collect_fees: false,
            },
        );
    }

    #[generate_trait]
    impl Internal of InternalTrait {
        fn check_core(self: @ContractState) -> ICoreDispatcher {
            let core = self.core.read();
            check_caller_is_core(core);
            core
        }

        fn check_pool_key(self: @ContractState, pool_key: PoolKey) {
            assert(pool_key.token0.is_non_zero(), 'TOKEN0_ZERO');
            assert(pool_key.token0 < pool_key.token1, 'TOKEN_ORDER');
            assert(pool_key.fee == KUBO_POOL_FEE_1_PERCENT, 'POOL_FEE');
            assert(pool_key.tick_spacing == 1, 'TICK_SPACING');
            assert(pool_key.extension == get_contract_address(), 'WRONG_EXTENSION');
        }

        // Binary-searches observations and reconstructs cumulative tick at the
        // requested time. The current tick is extrapolated after the newest
        // observation; older intervals are interpolated from adjacent samples.
        fn get_tick_cumulative_at(
            self: @ContractState,
            entry: StoragePath<PoolState>,
            count: u64,
            current_tick: i129,
            time: u64,
        ) -> i129 {
            let oldest_index = oldest_observation_index(count, TWAP_OBSERVATION_CAPACITY);
            // Find the first observation strictly after the target, then
            // use its predecessor as the interpolation base. The half-open
            // [low, high) search always advances, including the two-element
            // boundary case that can stall a conventional binary search.
            let mut low = oldest_index;
            let mut high = count;
            while low < high {
                let middle = low + (high - low) / 2;
                let candidate = entry.snapshots.read(observation_slot(middle, TWAP_OBSERVATION_CAPACITY));
                let (next_low, next_high) = lower_bound_step(
                    low, high, candidate.block_timestamp, time,
                );
                low = next_low;
                high = next_high;
            };
            let index = if low == oldest_index { oldest_index } else { low - 1 };
            let snapshot = entry.snapshots.read(observation_slot(index, TWAP_OBSERVATION_CAPACITY));
            assert(snapshot.block_timestamp <= time, 'TWAP_TIME_BEFORE_HISTORY');

            if snapshot.block_timestamp == time {
                snapshot.tick_cumulative
            } else if index == count - 1 {
                snapshot.tick_cumulative
                    + current_tick
                        * i129 {
                            mag: (time - snapshot.block_timestamp).into(),
                            sign: false,
                        }
            } else {
                let next = entry.snapshots.read(observation_slot(index + 1, TWAP_OBSERVATION_CAPACITY));
                interpolate_tick_cumulative(
                    snapshot.tick_cumulative,
                    next.tick_cumulative,
                    snapshot.block_timestamp,
                    next.block_timestamp,
                    time,
                )
            }
        }

        fn get_average_tick_over_period(
            self: @ContractState,
            pool_key: PoolKey,
            start_time: u64,
            end_time: u64,
        ) -> i129 {
            assert(end_time > start_time, 'TWAP_PERIOD_ZERO');
            assert(end_time <= get_block_timestamp(), 'TWAP_FUTURE');
            let key = (pool_key.token0, pool_key.token1);
            let entry = self.pool_state.entry(key);
            let count = entry.count.read();
            assert(count > 0, 'TWAP_POOL_NOT_INITIALIZED');
            let oldest_index = oldest_observation_index(count, TWAP_OBSERVATION_CAPACITY);
            let first = entry.snapshots.read(observation_slot(oldest_index, TWAP_OBSERVATION_CAPACITY));
            assert(start_time >= first.block_timestamp, 'TWAP_HISTORY_TOO_SHORT');

            let current_tick = self.core.read().get_pool_price(pool_key).tick;
            let start_cumulative = self.get_tick_cumulative_at(
                entry, count, current_tick, start_time,
            );
            let end_cumulative = self.get_tick_cumulative_at(
                entry, count, current_tick, end_time,
            );
            average_tick(start_cumulative, end_cumulative, start_time, end_time)
        }
    }

    #[abi(embed_v0)]
    impl KuboTwapExtensionImpl of IKuboTwapExtension<ContractState> {
        fn set_custody(ref self: ContractState, custody: ContractAddress) {
            assert(get_caller_address() == self.factory.read(), 'ONLY_FACTORY');
            assert(self.custody.read().is_zero(), 'CUSTODY_ALREADY_SET');
            assert(!custody.is_zero(), 'CUSTODY_ZERO');
            self.custody.write(custody);
        }

        fn get_average_tick_over_last(
            self: @ContractState,
            pool_key: PoolKey,
        ) -> i129 {
            self.check_pool_key(pool_key);
            let now = get_block_timestamp();
            assert(now >= BUYBACK_TWAP_PERIOD_SECONDS, 'TWAP_NOT_READY');
            self.get_average_tick_over_period(
                pool_key,
                now - BUYBACK_TWAP_PERIOD_SECONDS,
                now,
            )
        }
    }

    #[abi(embed_v0)]
    impl EkuboExtensionImpl of IExtension<ContractState> {
        fn before_initialize_pool(
            ref self: ContractState,
            caller: ContractAddress,
            pool_key: PoolKey,
            initial_tick: i129,
        ) {
            self.check_core();
            assert(is_authorized_pool_initializer(caller, self.custody.read()), 'ONLY_CUSTODY');
            self.check_pool_key(pool_key);
        }

        fn after_initialize_pool(
            ref self: ContractState,
            caller: ContractAddress,
            pool_key: PoolKey,
            initial_tick: i129,
        ) {
            self.check_core();
            assert(is_authorized_pool_initializer(caller, self.custody.read()), 'ONLY_CUSTODY');
            self.check_pool_key(pool_key);
            let entry = self.pool_state.entry((pool_key.token0, pool_key.token1));
            assert(entry.count.read() == 0, 'POOL_ALREADY_INITIALIZED');
            entry.count.write(1);
            entry.snapshots.write(
                0,
                Snapshot {
                    block_timestamp: get_block_timestamp(),
                    tick_cumulative: Zero::zero(),
                },
            );
        }

        fn before_swap(
            ref self: ContractState,
            caller: ContractAddress,
            pool_key: PoolKey,
            params: SwapParameters,
        ) {
            let core = self.check_core();
            self.check_pool_key(pool_key);
            let entry = self.pool_state.entry((pool_key.token0, pool_key.token1));
            let count = entry.count.read();
            assert(count > 0, 'TWAP_POOL_NOT_INITIALIZED');
            // Read the current pool price before deciding whether this swap
            // should create a TWAP observation.
            let price = core.get_pool_price(pool_key);

            // Zero-amount swaps are used by read-only price queries. They must
            // keep the price limit at the current price and must not record an
            // observation or advance TWAP history.
            if params.amount.mag == 0 {
                assert(
                    params.sqrt_ratio_limit == price.sqrt_ratio,
                    'TWAP_ZERO_SWAP_LIMIT_MISMATCH',
                );
                return;
            }

            // A nonzero-amount swap whose limit is already the current price
            // cannot execute a trade. Ignore it so it cannot consume an
            // observation slot or advance the TWAP history.
            if !is_price_moving_swap(params.amount.mag, params.sqrt_ratio_limit, price.sqrt_ratio) {
                return;
            }

            let last_snapshot = entry.snapshots.read(observation_slot(count - 1, TWAP_OBSERVATION_CAPACITY));
            let now = get_block_timestamp();
            if should_record_swap(params.amount.mag, last_snapshot.block_timestamp, now) {
                let elapsed = now - last_snapshot.block_timestamp;
                // Only the first price-moving swap at a new timestamp records
                // the prior tick. Same-timestamp swaps cannot rewrite history.
                entry.snapshots.write(
                    observation_slot(count, TWAP_OBSERVATION_CAPACITY),
                    Snapshot {
                        block_timestamp: now,
                        tick_cumulative: last_snapshot.tick_cumulative
                            + price.tick
                                * i129 {
                                    mag: elapsed.into(),
                                    sign: false,
                                },
                    },
                );
                entry.count.write(count + 1);
            }
        }

        fn after_swap(
            ref self: ContractState,
            caller: ContractAddress,
            pool_key: PoolKey,
            params: SwapParameters,
            delta: Delta,
        ) {
            self.check_core();
            assert(false, 'UNUSED_CALL_POINT');
        }

        fn before_update_position(
            ref self: ContractState,
            caller: ContractAddress,
            pool_key: PoolKey,
            params: UpdatePositionParameters,
        ) {
            self.check_core();
            assert(false, 'UNUSED_CALL_POINT');
        }

        fn after_update_position(
            ref self: ContractState,
            caller: ContractAddress,
            pool_key: PoolKey,
            params: UpdatePositionParameters,
            delta: Delta,
        ) {
            self.check_core();
            assert(false, 'UNUSED_CALL_POINT');
        }

        fn before_collect_fees(
            ref self: ContractState,
            caller: ContractAddress,
            pool_key: PoolKey,
            salt: felt252,
            bounds: Bounds,
        ) {
            self.check_core();
            assert(false, 'UNUSED_CALL_POINT');
        }

        fn after_collect_fees(
            ref self: ContractState,
            caller: ContractAddress,
            pool_key: PoolKey,
            salt: felt252,
            bounds: Bounds,
            delta: Delta,
        ) {
            self.check_core();
            assert(false, 'UNUSED_CALL_POINT');
        }
    }
}

pub fn is_authorized_pool_initializer(caller: ContractAddress, custody: ContractAddress) -> bool {
    !custody.is_zero() && caller == custody
}

const KUBO_POOL_FEE_1_PERCENT: u128 = 3402823669209384634633746074317682114;
const BUYBACK_TWAP_PERIOD_SECONDS: u64 = 1_800;
const TWAP_OBSERVATION_CAPACITY: u64 = 8_192;
