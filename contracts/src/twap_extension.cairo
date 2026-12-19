use starknet::ContractAddress;
use ekubo::types::i129::i129;
use ekubo::types::keys::PoolKey;

#[starknet::interface]
pub trait IKuboTwapExtension<TContractState> {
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
        get_block_timestamp, get_contract_address, get_execution_info, ContractAddress,
        SyscallResultTrait,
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
    use super::{
        IKuboTwapExtension, KUBO_POOL_FEE_1_PERCENT, BUYBACK_TWAP_PERIOD_SECONDS,
        TWAP_OBSERVATION_CAPACITY,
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
        core: ICoreDispatcher,
        pool_state: Map<(ContractAddress, ContractAddress), PoolState>,
    }

    #[constructor]
    fn constructor(ref self: ContractState, core: ContractAddress) {
        assert(
            get_execution_info().unbox().tx_info.chain_id == STARKNET_MAINNET_CHAIN_ID,
            'MAINNET_ONLY',
        );
        assert(!core.is_zero(), 'CORE_ZERO');
        assert(core.into() == EKUBO_MAINNET_CORE, 'EKUBO_CORE_MISMATCH');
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

        // Finds the cumulative tick at a timestamp. Between observations the
        // pool tick is constant; after the newest observation the current tick
        // is extrapolated only for the time elapsed since that observation.
        fn get_tick_cumulative_at(
            self: @ContractState,
            entry: StoragePath<PoolState>,
            count: u64,
            current_tick: i129,
            time: u64,
        ) -> i129 {
            let oldest_index = if count > TWAP_OBSERVATION_CAPACITY {
                count - TWAP_OBSERVATION_CAPACITY
            } else {
                0_u64
            };
            let mut left = oldest_index;
            let mut right = count;
            let (index, snapshot) = loop {
                let middle = (left + right) / 2;
                let candidate = entry.snapshots.read(middle % TWAP_OBSERVATION_CAPACITY);
                if candidate.block_timestamp == time {
                    break (middle, candidate);
                } else if candidate.block_timestamp > time {
                    assert(middle > 0, 'TWAP_TIME_BEFORE_HISTORY');
                    right = middle;
                } else {
                    let next_index = middle + 1;
                    if next_index >= count {
                        break (middle, candidate);
                    } else {
                        let next_snapshot = entry.snapshots.read(next_index % TWAP_OBSERVATION_CAPACITY);
                        if next_snapshot.block_timestamp > time {
                            break (middle, candidate);
                        } else {
                            left = next_index;
                        }
                    }
                }
            };

            if snapshot.block_timestamp == time {
                snapshot.tick_cumulative
            } else {
                let tick = if index == count - 1 {
                    current_tick
                } else {
                    let next = entry.snapshots.read((index + 1) % TWAP_OBSERVATION_CAPACITY);
                    (next.tick_cumulative - snapshot.tick_cumulative)
                        / i129 {
                            mag: (next.block_timestamp - snapshot.block_timestamp).into(),
                            sign: false,
                        }
                };
                snapshot.tick_cumulative
                    + tick
                        * i129 {
                            mag: (time - snapshot.block_timestamp).into(),
                            sign: false,
                        }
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
            let oldest_index = if count > TWAP_OBSERVATION_CAPACITY {
                count - TWAP_OBSERVATION_CAPACITY
            } else {
                0_u64
            };
            let first = entry.snapshots.read(oldest_index % TWAP_OBSERVATION_CAPACITY);
            assert(start_time >= first.block_timestamp, 'TWAP_HISTORY_TOO_SHORT');

            let current_tick = self.core.read().get_pool_price(pool_key).tick;
            let start_cumulative = self.get_tick_cumulative_at(
                entry, count, current_tick, start_time,
            );
            let end_cumulative = self.get_tick_cumulative_at(
                entry, count, current_tick, end_time,
            );
            (end_cumulative - start_cumulative)
                / i129 {
                    mag: (end_time - start_time).into(),
                    sign: false,
                }
        }
    }

    #[abi(embed_v0)]
    impl KuboTwapExtensionImpl of IKuboTwapExtension<ContractState> {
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
            self.check_pool_key(pool_key);
        }

        fn after_initialize_pool(
            ref self: ContractState,
            caller: ContractAddress,
            pool_key: PoolKey,
            initial_tick: i129,
        ) {
            self.check_core();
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
            let last_snapshot = entry.snapshots.read((count - 1) % TWAP_OBSERVATION_CAPACITY);
            let now = get_block_timestamp();
            let elapsed = now - last_snapshot.block_timestamp;

            // Record only once per block timestamp. This freezes the old tick
            // before the first swap at that timestamp, so same-block price
            // manipulation cannot rewrite the already elapsed TWAP history.
            if elapsed > 0 {
                let tick = core.get_pool_price(pool_key).tick;
                entry.snapshots.write(
                    count % TWAP_OBSERVATION_CAPACITY,
                    Snapshot {
                        block_timestamp: now,
                        tick_cumulative: last_snapshot.tick_cumulative
                            + tick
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

const KUBO_POOL_FEE_1_PERCENT: u128 = 3402823669209384634633746074317682114;
const BUYBACK_TWAP_PERIOD_SECONDS: u64 = 1_800;
// Bound per-pool storage while retaining far more than the expected number of
// Starknet block observations in a 30-minute window. If overwritten history is
// needed, TWAP reads fail closed rather than silently shortening the window.
const TWAP_OBSERVATION_CAPACITY: u64 = 8_192;
