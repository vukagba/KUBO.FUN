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
pub trait IKuboTokenBurn<TContractState> {
    fn burn_from_custody(ref self: TContractState, amount: u256);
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
}

#[starknet::interface]
pub trait IKuboRewardsDistributor<TContractState> {
    fn register_funding(ref self: TContractState, reward_token: ContractAddress, amount: u128);
}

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
    fn set_buyback_burner(ref self: TContractState, burner: ContractAddress);
    fn burn_buyback_tokens(ref self: TContractState, token: ContractAddress, amount: u128);
    fn execute_buyback(ref self: TContractState, position_id: u64) -> u128;
    fn execute_buyback_chunk(
        ref self: TContractState,
        position_id: u64,
        max_quote_amount: u128,
    ) -> u128;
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
        IKuboTokenBurnDispatcher, IKuboTokenBurnDispatcherTrait,
        IKuboBuybackBurnerDispatcher, IKuboBuybackBurnerDispatcherTrait,
        IKuboRewardsDistributorDispatcher, IKuboRewardsDistributorDispatcherTrait,
        KUBO_POOL_FEE_1_PERCENT, Map, PoolKey, PoolKeyTrait, StorageMapReadAccess,
        StorageMapWriteAccess, StoragePointerReadAccess, StoragePointerWriteAccess,
        TryInto, Zero, get_caller_address, get_contract_address, i129,
    };

    fn bps_amount(amount: u128, bps: u16) -> u128 {
        let result: u256 = (amount.into() * bps.into()) / 10_000_u256;
        result.try_into().expect('BPS_AMOUNT_OVERFLOW')
    }

    #[storage]
    pub struct Storage {
        owner: ContractAddress,
        treasury: ContractAddress,
        buyback_burner_contract: ContractAddress,
        core: ContractAddress,
        positions: ContractAddress,
        twap_extension: ContractAddress,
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
        position_buyback_burner: Map<u64, ContractAddress>,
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
        token0_creator_pot: u128,
        token0_creator_wallet_amount: u128,
        token0_treasury_amount: u128,
        token1_gross_fee: u128,
        token1_protocol_fee: u128,
        token1_net_fee: u128,
        token1_creator_pot: u128,
        token1_creator_wallet_amount: u128,
        token1_treasury_amount: u128,
        token0_holder_amount: u128,
        token0_burn_amount: u128,
        token1_holder_amount: u128,
        token1_buyback_quote_amount: u128,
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
        twap_extension: ContractAddress,
    ) {
        assert(!owner.is_zero(), 'OWNER_ZERO');
        assert(!treasury.is_zero(), 'TREASURY_ZERO');
        assert(!core.is_zero(), 'CORE_ZERO');
        assert(!positions.is_zero(), 'POSITIONS_ZERO');
        assert(!twap_extension.is_zero(), 'TWAP_EXTENSION_ZERO');

        self.owner.write(owner);
        self.treasury.write(treasury);
        self.core.write(core);
        self.positions.write(positions);
        self.twap_extension.write(twap_extension);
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
            assert(pool_key.extension == self.twap_extension.read(), 'TWAP_EXTENSION_MISMATCH');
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
            assert(get_caller_address() == self.owner.read(), 'ONLY_FACTORY');
            assert(self.position_exists.read(position_id), 'UNKNOWN_POSITION');

            let creator = self.position_creator.read(position_id);
            let treasury = self.treasury.read();
            let token0_address = self.position_token0.read(position_id);
            let token1_address = self.position_token1.read(position_id);
            let pool_key = PoolKey {
                token0: token0_address,
                token1: token1_address,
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

            // Ekubo Positions deducts its 20% protocol share before returning
            // fees to custody. Kubo then reserves half of the net 80% pot.
            let positions = IPositionsDispatcher {
                contract_address: self.positions.read(),
            };
            let position_info = positions.get_token_info(position_id, pool_key, bounds);
            let (net0, net1) = positions.collect_fees(position_id, pool_key, bounds);
            assert(position_info.fees0 >= net0, 'TOKEN0_FEE_ACCOUNTING');
            assert(position_info.fees1 >= net1, 'TOKEN1_FEE_ACCOUNTING');
            let protocol0 = position_info.fees0 - net0;
            let protocol1 = position_info.fees1 - net1;

            // Give odd-unit rounding dust to the creator pot, as specified.
            let treasury0 = net0 / 2;
            let treasury1 = net1 / 2;
            let creator_pot0 = net0 - treasury0;
            let creator_pot1 = net1 - treasury1;

            let holder_bps = self.holder_rewards_bps.read(position_id);
            let burn_bps = self.creator_burn_bps.read(position_id);
            let holder_address = self.rewards_distributor.read(position_id);
            let burner_address = self.position_buyback_burner.read(position_id);

            let holder0 = bps_amount(creator_pot0, holder_bps);
            let burn0 = bps_amount(creator_pot0, burn_bps);
            let wallet0 = creator_pot0 - holder0 - burn0;
            let holder1 = bps_amount(creator_pot1, holder_bps);
            let burn1 = bps_amount(creator_pot1, burn_bps);
            let wallet1 = creator_pot1 - holder1 - burn1;

            if wallet0 > 0 {
                assert(IERC20Dispatcher { contract_address: token0_address }.transfer(creator, wallet0.into()), 'CREATOR_TOKEN0');
            }
            if holder0 > 0 {
                assert(!holder_address.is_zero(), 'HOLDER_DISTRIBUTOR_MISSING');
                assert(IERC20Dispatcher { contract_address: token0_address }.transfer(holder_address, holder0.into()), 'HOLDER_TOKEN0');
                IKuboRewardsDistributorDispatcher { contract_address: holder_address }.register_funding(token0_address, holder0);
            }
            if burn0 > 0 {
                IKuboTokenBurnDispatcher { contract_address: token0_address }.burn_from_custody(burn0.into());
            }
            if treasury0 > 0 {
                assert(IERC20Dispatcher { contract_address: token0_address }.transfer(treasury, treasury0.into()), 'TREASURY_TOKEN0');
            }

            if wallet1 > 0 {
                assert(IERC20Dispatcher { contract_address: token1_address }.transfer(creator, wallet1.into()), 'CREATOR_TOKEN1');
            }
            if holder1 > 0 {
                assert(!holder_address.is_zero(), 'HOLDER_DISTRIBUTOR_MISSING');
                assert(IERC20Dispatcher { contract_address: token1_address }.transfer(holder_address, holder1.into()), 'HOLDER_TOKEN1');
                IKuboRewardsDistributorDispatcher { contract_address: holder_address }.register_funding(token1_address, holder1);
            }
            if burn1 > 0 {
                assert(!burner_address.is_zero(), 'BUYBACK_BURNER_MISSING');
                assert(IERC20Dispatcher { contract_address: token1_address }.transfer(burner_address, burn1.into()), 'BUYBACK_FUNDING');
                IKuboBuybackBurnerDispatcher { contract_address: burner_address }
                    .queue_buyback(token1_address, token0_address, burn1);
            }
            if treasury1 > 0 {
                assert(IERC20Dispatcher { contract_address: token1_address }.transfer(treasury, treasury1.into()), 'TREASURY_TOKEN1');
            }

            self.emit(
                PositionFeesDistributed {
                    position_id,
                    creator,
                    token0_gross_fee: position_info.fees0,
                    token0_protocol_fee: protocol0,
                    token0_net_fee: net0,
                    token0_creator_pot: creator_pot0,
                    token0_creator_wallet_amount: wallet0,
                    token0_treasury_amount: treasury0,
                    token1_gross_fee: position_info.fees1,
                    token1_protocol_fee: protocol1,
                    token1_net_fee: net1,
                    token1_creator_pot: creator_pot1,
                    token1_creator_wallet_amount: wallet1,
                    token1_treasury_amount: treasury1,
                    token0_holder_amount: holder0,
                    token0_burn_amount: burn0,
                    token1_holder_amount: holder1,
                    token1_buyback_quote_amount: burn1,
                },
            );

            (net0, net1)
        }

        fn set_creator_fee_allocation(
            ref self: ContractState,
            position_id: u64,
            creator_wallet_bps: u16,
            holder_rewards_bps: u16,
            burn_bps: u16,
            rewards_distributor: ContractAddress,
            buyback_burner: ContractAddress,
        ) {
            assert(self.position_exists.read(position_id), 'UNKNOWN_POSITION');
            assert(get_caller_address() == self.owner.read(), 'ONLY_FACTORY');
            assert(
                creator_wallet_bps + holder_rewards_bps + burn_bps == 10_000,
                'CREATOR_SPLIT_MUST_EQUAL_100',
            );
            if holder_rewards_bps > 0 {
                assert(!rewards_distributor.is_zero(), 'HOLDER_DISTRIBUTOR_ZERO');
            }
            if burn_bps > 0 {
                assert(!buyback_burner.is_zero(), 'BUYBACK_BURNER_ZERO');
            }
            self.creator_wallet_bps.write(position_id, creator_wallet_bps);
            self.holder_rewards_bps.write(position_id, holder_rewards_bps);
            self.creator_burn_bps.write(position_id, burn_bps);
            self.rewards_distributor.write(position_id, rewards_distributor);
            self.position_buyback_burner.write(position_id, buyback_burner);
        }

        fn get_creator_fee_allocation(
            self: @ContractState, position_id: u64,
        ) -> (u16, u16, u16, ContractAddress, ContractAddress) {
            (
                self.creator_wallet_bps.read(position_id),
                self.holder_rewards_bps.read(position_id),
                self.creator_burn_bps.read(position_id),
                self.rewards_distributor.read(position_id),
                self.position_buyback_burner.read(position_id),
            )
        }

        fn set_buyback_burner(ref self: ContractState, burner: ContractAddress) {
            assert(get_caller_address() == self.owner.read(), 'ONLY_OWNER');
            assert(!burner.is_zero(), 'BUYBACK_BURNER_ZERO');
            assert(self.buyback_burner_contract.read().is_zero(), 'BUYBACK_BURNER_ALREADY_SET');
            self.buyback_burner_contract.write(burner);
        }

        fn burn_buyback_tokens(
            ref self: ContractState, token: ContractAddress, amount: u128,
        ) {
            assert(get_caller_address() == self.buyback_burner_contract.read(), 'ONLY_BUYBACK_BURNER');
            assert(!token.is_zero() && amount > 0, 'INVALID_BUYBACK_BURN');
            IKuboTokenBurnDispatcher { contract_address: token }.burn_from_custody(amount.into());
        }

        fn execute_buyback(
            ref self: ContractState, position_id: u64,
        ) -> u128 {
            assert(get_caller_address() == self.owner.read(), 'ONLY_FACTORY');
            assert(self.position_exists.read(position_id), 'UNKNOWN_POSITION');
            let quote_token = self.position_token1.read(position_id);
            let launch_token = self.position_token0.read(position_id);
            IKuboBuybackBurnerDispatcher { contract_address: self.buyback_burner_contract.read() }
                .execute_buyback(quote_token, launch_token)
        }

        fn execute_buyback_chunk(
            ref self: ContractState, position_id: u64, max_quote_amount: u128,
        ) -> u128 {
            assert(get_caller_address() == self.owner.read(), 'ONLY_FACTORY');
            assert(self.position_exists.read(position_id), 'UNKNOWN_POSITION');
            assert(max_quote_amount > 0, 'BUYBACK_CHUNK_ZERO');
            let quote_token = self.position_token1.read(position_id);
            let launch_token = self.position_token0.read(position_id);
            IKuboBuybackBurnerDispatcher { contract_address: self.buyback_burner_contract.read() }
                .execute_buyback_chunk(quote_token, launch_token, max_quote_amount)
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
