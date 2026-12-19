use core::num::traits::Zero;
use starknet::storage::{
    Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
    StoragePointerWriteAccess,
};
use starknet::{ContractAddress, get_caller_address};
use ekubo::interfaces::core::{ICoreDispatcher, ICoreDispatcherTrait};
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use ekubo::interfaces::positions::{IPositionsDispatcher, IPositionsDispatcherTrait};
use ekubo::math::liquidity::liquidity_delta_to_amount_delta;
use ekubo::math::max_liquidity::max_liquidity;
use ekubo::math::ticks::tick_to_sqrt_ratio;
use ekubo::types::bounds::{Bounds, BoundsTrait};
use ekubo::types::i129::i129;
use ekubo::types::keys::{PoolKey, PoolKeyTrait};

// Ekubo PoolKey.fee is a 0.128 fixed-point value.
// floor(2^128 / 100) is the exact 1% pool fee encoding.
const KUBO_POOL_FEE_1_PERCENT: u128 = 3402823669209384634633746074317682114;

#[starknet::interface]
pub trait IKuboPositionCustody<TContractState> {
    fn create_locked_position(
        ref self: TContractState,
        creator: ContractAddress,
        pool_key: PoolKey,
        bounds: Bounds,
        initial_tick: i129,
        amount0: u128,
        amount1: u128,
        min_liquidity: u128,
    ) -> u64;

    fn collect_position_fees(ref self: TContractState, position_id: u64) -> (u128, u128);

    fn set_treasury(ref self: TContractState, treasury: ContractAddress);

    fn get_position_creator(self: @TContractState, position_id: u64) -> ContractAddress;

    fn get_treasury(self: @TContractState) -> ContractAddress;
}

#[starknet::contract]
pub mod KuboPositionCustody {
    use super::{
        Bounds, BoundsTrait, ContractAddress, ICoreDispatcher, ICoreDispatcherTrait,
        IERC20Dispatcher, IERC20DispatcherTrait, IPositionsDispatcher,
        IPositionsDispatcherTrait, IKuboPositionCustody, liquidity_delta_to_amount_delta,
        max_liquidity, tick_to_sqrt_ratio,
        KUBO_POOL_FEE_1_PERCENT, Map, PoolKey, PoolKeyTrait, StorageMapReadAccess,
        StorageMapWriteAccess, StoragePointerReadAccess, StoragePointerWriteAccess,
        Zero, get_caller_address, i129,
    };

    #[storage]
    pub struct Storage {
        owner: ContractAddress,
        treasury: ContractAddress,
        core: ContractAddress,
        positions: ContractAddress,
        position_exists: Map<u64, bool>,
        position_creator: Map<u64, ContractAddress>,
        position_token0: Map<u64, ContractAddress>,
        position_token1: Map<u64, ContractAddress>,
        position_fee: Map<u64, u128>,
        position_tick_spacing: Map<u64, u128>,
        position_extension: Map<u64, ContractAddress>,
        position_lower_mag: Map<u64, u128>,
        position_lower_sign: Map<u64, bool>,
        position_upper_mag: Map<u64, u128>,
        position_upper_sign: Map<u64, bool>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        PositionCreated: PositionCreated,
        PositionFeesDistributed: PositionFeesDistributed,
        TreasuryUpdated: TreasuryUpdated,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PositionCreated {
        #[key]
        position_id: u64,
        creator: ContractAddress,
        token0: ContractAddress,
        token1: ContractAddress,
        amount0: u128,
        amount1: u128,
        liquidity: u128,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PositionFeesDistributed {
        #[key]
        position_id: u64,
        creator: ContractAddress,
        token0_gross_fee: u128,
        token0_protocol_fee: u128,
        token0_net_fee: u128,
        token0_creator_amount: u128,
        token0_treasury_amount: u128,
        token1_gross_fee: u128,
        token1_protocol_fee: u128,
        token1_net_fee: u128,
        token1_creator_amount: u128,
        token1_treasury_amount: u128,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TreasuryUpdated {
        previous_treasury: ContractAddress,
        new_treasury: ContractAddress,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        treasury: ContractAddress,
        core: ContractAddress,
        positions: ContractAddress,
    ) {
        assert(!owner.is_zero(), 'OWNER_ZERO');
        assert(!treasury.is_zero(), 'TREASURY_ZERO');
        assert(!core.is_zero(), 'CORE_ZERO');
        assert(!positions.is_zero(), 'POSITIONS_ZERO');

        self.owner.write(owner);
        self.treasury.write(treasury);
        self.core.write(core);
        self.positions.write(positions);
    }

    #[abi(embed_v0)]
    impl KuboPositionCustodyImpl of IKuboPositionCustody<ContractState> {
        fn create_locked_position(
            ref self: ContractState,
            creator: ContractAddress,
            pool_key: PoolKey,
            bounds: Bounds,
            initial_tick: i129,
            amount0: u128,
            amount1: u128,
            min_liquidity: u128,
        ) -> u64 {
            assert(get_caller_address() == self.owner.read(), 'ONLY_OWNER');
            assert(!creator.is_zero(), 'CREATOR_ZERO');
            pool_key.check_valid();
            assert(pool_key.fee == KUBO_POOL_FEE_1_PERCENT, 'POOL_FEE');
            assert(pool_key.extension.is_zero(), 'EXTENSION_DISABLED');
            assert(amount0 > 0 || amount1 > 0, 'EMPTY_LIQUIDITY');
            assert(min_liquidity > 0, 'MIN_LIQUIDITY_ZERO');
            bounds.check_valid(pool_key.tick_spacing);

            // The new token address makes this pool unique. Pool initialization,
            // token funding, NFT minting and liquidity deposit all revert atomically.
            let core = ICoreDispatcher { contract_address: self.core.read() };
            core.initialize_pool(pool_key, initial_tick);
            let pool_price = core.get_pool_price(pool_key);
            let sqrt_lower = tick_to_sqrt_ratio(bounds.lower);
            let sqrt_upper = tick_to_sqrt_ratio(bounds.upper);

            // Treat the caller's amounts as maximum budgets. Calculate the exact
            // amounts required for the maximum supported liquidity so no excess
            // token dust is sent into Ekubo's shared Positions contract.
            let liquidity = max_liquidity(
                pool_price.sqrt_ratio,
                sqrt_lower,
                sqrt_upper,
                amount0,
                amount1,
            );
            assert(liquidity >= min_liquidity, 'MIN_LIQUIDITY');
            assert(liquidity > 0, 'ZERO_LIQUIDITY');
            let required = liquidity_delta_to_amount_delta(
                pool_price.sqrt_ratio,
                i129 { mag: liquidity, sign: false },
                sqrt_lower,
                sqrt_upper,
            );
            let exact_amount0 = required.amount0.mag;
            let exact_amount1 = required.amount1.mag;
            assert(exact_amount0 <= amount0, 'TOKEN0_BUDGET');
            assert(exact_amount1 <= amount1, 'TOKEN1_BUDGET');

            let positions_address = self.positions.read();
            let token0 = IERC20Dispatcher { contract_address: pool_key.token0 };
            let token1 = IERC20Dispatcher { contract_address: pool_key.token1 };

            // Never consume or mix with pre-existing balances belonging to
            // another position owner in the shared Positions contract.
            assert(token0.balanceOf(positions_address) == 0, 'TOKEN0_POSITIONS_DUST');
            assert(token1.balanceOf(positions_address) == 0, 'TOKEN1_POSITIONS_DUST');

            if exact_amount0 > 0 {
                assert(
                    token0.transfer(positions_address, exact_amount0.into()),
                    'TOKEN0_TRANSFER',
                );
            }
            if exact_amount1 > 0 {
                assert(
                    token1.transfer(positions_address, exact_amount1.into()),
                    'TOKEN1_TRANSFER',
                );
            }

            // mint_v2 assigns the NFT to this custody contract because this
            // contract is the caller. No NFT-transfer or principal-withdrawal
            // entrypoint is exposed by this contract.
            let positions = IPositionsDispatcher { contract_address: positions_address };
            let position_id = positions.mint_v2(Zero::zero());
            let deposited_liquidity = positions
                .deposit_amounts(
                    position_id,
                    pool_key,
                    bounds,
                    exact_amount0,
                    exact_amount1,
                    min_liquidity,
                );
            assert(deposited_liquidity == liquidity, 'LIQUIDITY_MISMATCH');
            assert(token0.balanceOf(positions_address) == 0, 'TOKEN0_DUST_REMAINS');
            assert(token1.balanceOf(positions_address) == 0, 'TOKEN1_DUST_REMAINS');

            self.position_exists.write(position_id, true);
            self.position_creator.write(position_id, creator);
            self.position_token0.write(position_id, pool_key.token0);
            self.position_token1.write(position_id, pool_key.token1);
            self.position_fee.write(position_id, pool_key.fee);
            self.position_tick_spacing.write(position_id, pool_key.tick_spacing);
            self.position_extension.write(position_id, pool_key.extension);
            self.position_lower_mag.write(position_id, bounds.lower.mag);
            self.position_lower_sign.write(position_id, bounds.lower.sign);
            self.position_upper_mag.write(position_id, bounds.upper.mag);
            self.position_upper_sign.write(position_id, bounds.upper.sign);

            self.emit(
                PositionCreated {
                    position_id,
                    creator,
                    token0: pool_key.token0,
                    token1: pool_key.token1,
                    amount0: exact_amount0,
                    amount1: exact_amount1,
                    liquidity: deposited_liquidity,
                },
            );

            position_id
        }

        fn collect_position_fees(
            ref self: ContractState, position_id: u64,
        ) -> (u128, u128) {
            assert(self.position_exists.read(position_id), 'UNKNOWN_POSITION');

            let creator = self.position_creator.read(position_id);
            let treasury = self.treasury.read();
            let pool_key = PoolKey {
                token0: self.position_token0.read(position_id),
                token1: self.position_token1.read(position_id),
                fee: self.position_fee.read(position_id),
                tick_spacing: self.position_tick_spacing.read(position_id),
                extension: self.position_extension.read(position_id),
            };
            let bounds = Bounds {
                lower: i129 {
                    mag: self.position_lower_mag.read(position_id),
                    sign: self.position_lower_sign.read(position_id),
                },
                upper: i129 {
                    mag: self.position_upper_mag.read(position_id),
                    sign: self.position_upper_sign.read(position_id),
                },
            };

            // Canonical Starknet Positions deducts its 20% protocol share
            // (rounded up at base-unit precision) before sending the net amount here.
            let positions = IPositionsDispatcher {
                contract_address: self.positions.read(),
            };
            let position_info = positions.get_token_info(position_id, pool_key, bounds);
            let (net0, net1) = positions.collect_fees(position_id, pool_key, bounds);

            // The pre-collection position view reports gross accrued fees;
            // the collection return values are net of Ekubo's protocol share.
            assert(position_info.fees0 >= net0, 'TOKEN0_FEE_ACCOUNTING');
            assert(position_info.fees1 >= net1, 'TOKEN1_FEE_ACCOUNTING');
            let protocol0 = position_info.fees0 - net0;
            let protocol1 = position_info.fees1 - net1;

            // Split net position fees equally. At normal fee sizes this is
            // 40% of gross fees each; Ekubo rounds its protocol fee up, and
            // any indivisible split remainder goes to the Kubo treasury.
            let creator0 = net0 / 2;
            let treasury0 = net0 - creator0;
            let creator1 = net1 / 2;
            let treasury1 = net1 - creator1;

            if creator0 > 0 {
                assert(
                    IERC20Dispatcher { contract_address: pool_key.token0 }
                        .transfer(creator, creator0.into()),
                    'CREATOR_TOKEN0',
                );
            }
            if treasury0 > 0 {
                assert(
                    IERC20Dispatcher { contract_address: pool_key.token0 }
                        .transfer(treasury, treasury0.into()),
                    'TREASURY_TOKEN0',
                );
            }
            if creator1 > 0 {
                assert(
                    IERC20Dispatcher { contract_address: pool_key.token1 }
                        .transfer(creator, creator1.into()),
                    'CREATOR_TOKEN1',
                );
            }
            if treasury1 > 0 {
                assert(
                    IERC20Dispatcher { contract_address: pool_key.token1 }
                        .transfer(treasury, treasury1.into()),
                    'TREASURY_TOKEN1',
                );
            }

            self.emit(
                PositionFeesDistributed {
                    position_id,
                    creator,
                    token0_gross_fee: position_info.fees0,
                    token0_protocol_fee: protocol0,
                    token0_net_fee: net0,
                    token0_creator_amount: creator0,
                    token0_treasury_amount: treasury0,
                    token1_gross_fee: position_info.fees1,
                    token1_protocol_fee: protocol1,
                    token1_net_fee: net1,
                    token1_creator_amount: creator1,
                    token1_treasury_amount: treasury1,
                },
            );

            (net0, net1)
        }

        fn set_treasury(ref self: ContractState, treasury: ContractAddress) {
            assert(get_caller_address() == self.owner.read(), 'ONLY_OWNER');
            assert(!treasury.is_zero(), 'TREASURY_ZERO');
            let previous_treasury = self.treasury.read();
            self.treasury.write(treasury);
            self.emit(TreasuryUpdated { previous_treasury, new_treasury: treasury });
        }

        fn get_position_creator(
            self: @ContractState, position_id: u64,
        ) -> ContractAddress {
            self.position_creator.read(position_id)
        }

        fn get_treasury(self: @ContractState) -> ContractAddress {
            self.treasury.read()
        }
    }
}
