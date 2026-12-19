use core::num::traits::Zero;
use core::traits::TryInto;
use starknet::storage::{
    Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
    StoragePointerWriteAccess,
};
use starknet::{ContractAddress, get_caller_address, get_contract_address};
use ekubo::interfaces::core::{ICoreDispatcher, ICoreDispatcherTrait};
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use ekubo::interfaces::erc721::{IERC721Dispatcher, IERC721DispatcherTrait};
use ekubo::interfaces::positions::{IPositionsDispatcher, IPositionsDispatcherTrait};

#[starknet::interface]
pub trait IPositionsClear<TContractState> {
    fn clear_minimum_to_recipient(
        self: @TContractState,
        token: IERC20Dispatcher,
        minimum: u256,
        recipient: ContractAddress,
    ) -> u256;
}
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
        launch_token: ContractAddress,
        pool_key: PoolKey,
        bounds: Bounds,
        initial_tick: i129,
        amount0: u128,
        amount1: u128,
        min_liquidity: u128,
    ) -> (u64, u128);

    fn collect_position_fees(ref self: TContractState, position_id: u64) -> (u128, u128);

    fn set_treasury(ref self: TContractState, treasury: ContractAddress);
    fn set_creator_fee_allocation(
        ref self: TContractState,
        position_id: u64,
        creator_wallet_bps: u16,
        holder_rewards_bps: u16,
        burn_bps: u16,
        rewards_distributor: ContractAddress,
        buyback_burner: ContractAddress,
    );
    fn get_creator_fee_allocation(self: @TContractState, position_id: u64) -> (u16, u16, u16, ContractAddress, ContractAddress);

    fn get_position_creator(self: @TContractState, position_id: u64) -> ContractAddress;

    fn get_treasury(self: @TContractState) -> ContractAddress;
}

#[starknet::contract]
pub mod KuboPositionCustody {
    use super::{
        Bounds, BoundsTrait, ContractAddress, ICoreDispatcher, ICoreDispatcherTrait,
        IERC20Dispatcher, IERC20DispatcherTrait, IERC721Dispatcher, IERC721DispatcherTrait, IPositionsDispatcher,
        IPositionsDispatcherTrait, IPositionsClearDispatcher, IPositionsClearDispatcherTrait, IKuboPositionCustody,
        KUBO_POOL_FEE_1_PERCENT, Map, PoolKey, PoolKeyTrait, StorageMapReadAccess,
        StorageMapWriteAccess, StoragePointerReadAccess, StoragePointerWriteAccess,
        TryInto, Zero, get_caller_address, get_contract_address, i129,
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
        creator_wallet_bps: Map<u64, u16>,
        holder_rewards_bps: Map<u64, u16>,
        creator_burn_bps: Map<u64, u16>,
        rewards_distributor: Map<u64, ContractAddress>,
        buyback_burner: Map<u64, ContractAddress>,
        creator_wallet_bps: Map<u64, u16>,
        holder_rewards_bps: Map<u64, u16>,
        creator_burn_bps: Map<u64, u16>,
        rewards_distributor: Map<u64, ContractAddress>,
        buyback_burner: Map<u64, ContractAddress>,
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
        token0_holder_amount: u128,
        token0_burn_amount: u128,
        token1_holder_amount: u128,
        token1_burn_amount: u128,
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
            launch_token: ContractAddress,
            pool_key: PoolKey,
            bounds: Bounds,
            initial_tick: i129,
            amount0: u128,
            amount1: u128,
            min_liquidity: u128,
        ) -> (u64, u128) {
            assert(get_caller_address() == self.owner.read(), 'ONLY_OWNER');
            assert(!creator.is_zero(), 'CREATOR_ZERO');
            assert(!launch_token.is_zero(), 'LAUNCH_TOKEN_ZERO');
            pool_key.check_valid();
            assert(pool_key.token0 == launch_token, 'LAUNCH_TOKEN_MUST_BE_TOKEN0');
            assert(pool_key.tick_spacing == 1, 'TICK_SPACING_MUST_BE_ONE');
            assert(bounds.lower == initial_tick, 'PRICE_MUST_EQUAL_LOWER_BOUND');
            assert(pool_key.fee == KUBO_POOL_FEE_1_PERCENT, 'POOL_FEE');
            assert(pool_key.extension.is_zero(), 'EXTENSION_DISABLED');
            assert(amount0 > 0, 'TOKEN0_LIQUIDITY_REQUIRED');
            assert(amount1 == 0, 'QUOTE_LIQUIDITY_FORBIDDEN');
            assert(min_liquidity > 0, 'MIN_LIQUIDITY_ZERO');
            bounds.check_valid(pool_key.tick_spacing);

            // The new token address makes this pool unique. Pool initialization,
            // token funding, NFT minting and liquidity deposit all revert atomically.
            let core = ICoreDispatcher { contract_address: self.core.read() };
            core.initialize_pool(pool_key, initial_tick);

            let positions_address = self.positions.read();
            let token0 = IERC20Dispatcher { contract_address: pool_key.token0 };
            let token1 = IERC20Dispatcher { contract_address: pool_key.token1 };

            // Positions is shared across every LP. The new launch token is
            // unique, so its balance must be zero before this launch. Do not
            // require or sweep the shared quote-token balance: other LPs may
            // have unrelated quote-token dust in the Positions contract.
            assert(token0.balanceOf(positions_address) == 0, 'TOKEN0_POSITIONS_DUST');
            let quote_balance_before = token1.balanceOf(positions_address);
            assert(token0.transfer(positions_address, amount0.into()), 'TOKEN0_TRANSFER');
            assert(token0.balanceOf(positions_address) == amount0.into(), 'TOKEN0_FUNDING_AMOUNT');

            // Mint the NFT to this custody contract, then deposit only the
            // explicit token0 budget. This avoids Positions.deposit() reading
            // and consuming any unrelated shared token balances.
            let positions = IPositionsDispatcher { contract_address: positions_address };
            let position_id = positions.mint_v2(0.try_into().unwrap());
            let liquidity = positions.deposit_amounts(
                position_id, pool_key, bounds, amount0, 0, min_liquidity,
            );
            assert(liquidity >= min_liquidity, 'MIN_LIQUIDITY_NOT_MET');

            // Clear only this unique launch token back to custody. Never clear
            // the shared quote asset from the Positions contract.
            let clear = IPositionsClearDispatcher { contract_address: positions_address };
            let unused0_raw = clear.clear_minimum_to_recipient(
                token0, 0, get_contract_address(),
            );
            let unused0: u128 = unused0_raw.try_into().expect('UNUSED0_OVERFLOW');
            assert(unused0 <= amount0, 'TOKEN0_BUDGET');
            assert(token0.balanceOf(positions_address) == 0, 'TOKEN0_DUST_REMAINS');
            assert(
                token1.balanceOf(positions_address) == quote_balance_before,
                'QUOTE_DUST_TOUCHED',
            );

            // Return any rounding remainder to the factory. It remains locked
            // there; no creator or external account can withdraw it.
            if unused0 > 0 {
                assert(
                    token0.transfer(self.owner.read(), unused0.into()),
                    'TOKEN0_REFUND',
                );
            }

            let deposited_amount0 = amount0 - unused0;
            let deposited_amount1 = 0_u128;
            assert(deposited_amount0.into() * 10_000_u256 >= amount0.into() * 9_500_u256, 'POOL_ALLOCATION_BELOW_95');
            assert(deposited_amount1 == 0, 'QUOTE_SIDE_NOT_ZERO');

            // Verify the exact active-boundary invariant. Ekubo's range is
            // [lower, upper): at lower, token0-only liquidity is active.
            let pool_price = positions.get_pool_price(pool_key);
            assert(pool_price.tick == initial_tick, 'INITIAL_TICK_MISMATCH');
            let position_info = positions.get_token_info(position_id, pool_key, bounds);
            assert(position_info.liquidity == liquidity, 'POSITION_LIQUIDITY_MISMATCH');
            assert(position_info.amount0 == deposited_amount0, 'TOKEN0_POSITION_AMOUNT');
            assert(position_info.amount1 == 0, 'TOKEN1_POSITION_AMOUNT');

            // The Positions manager mints the NFT to its direct caller. That
            // caller is this custody contract; no user or factory can transfer it.
            let nft = IERC721Dispatcher { contract_address: positions.get_nft_address() };
            assert(nft.ownerOf(position_id.into()) == get_contract_address(), 'NFT_NOT_CUSTODY');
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
            self.creator_wallet_bps.write(position_id, 10_000);
            self.holder_rewards_bps.write(position_id, 0);
            self.creator_burn_bps.write(position_id, 0);

            self.emit(
                PositionCreated {
                    position_id,
                    creator,
                    token0: pool_key.token0,
                    token1: pool_key.token1,
                    amount0: deposited_amount0,
                    amount1: deposited_amount1,
                    liquidity,
                },
            );

            (position_id, deposited_amount0)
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
