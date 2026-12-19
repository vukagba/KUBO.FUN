use core::array::SpanTrait;
use core::hash::HashStateTrait;
use core::num::traits::{Sqrt, Zero};
use core::pedersen::PedersenTrait;
use core::serde::Serde;
use core::traits::TryInto;
use starknet::storage::{
    Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
    StoragePointerWriteAccess,
};
use starknet::{
    ClassHash, ContractAddress, SyscallResultTrait, get_block_timestamp, get_caller_address,
    get_contract_address, get_execution_info,
};
use starknet::syscalls::deploy_syscall;
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use ekubo::math::max_liquidity::max_liquidity_for_token0;
use ekubo::math::ticks::{max_tick, sqrt_ratio_to_tick, tick_to_sqrt_ratio};
use ekubo::types::bounds::Bounds;
use ekubo::types::i129::i129;
use ekubo::types::keys::PoolKey;
use pragma_lib::abi::{IPragmaABIDispatcher, IPragmaABIDispatcherTrait};
use pragma_lib::types::DataType;
#[starknet::interface]
pub trait IKuboTokenVerification<TContractState> {
    fn totalSupply(self: @TContractState) -> u256;
    fn decimals(self: @TContractState) -> u8;
    fn balanceOf(self: @TContractState, account: ContractAddress) -> u256;
}

#[starknet::interface]
pub trait IQuoteTokenMetadata<TContractState> {
    fn decimals(self: @TContractState) -> u8;
}

#[starknet::interface]
pub trait IKuboTwapExtensionAdmin<TContractState> {
    fn set_custody(ref self: TContractState, custody: ContractAddress);
}

use crate::position_custody::{
    IKuboPositionCustodyDispatcher, IKuboPositionCustodyDispatcherTrait,
};

const STARKNET_MAINNET_CHAIN_ID: felt252 = 0x534e5f4d41494e;
const EKUBO_MAINNET_CORE: felt252 = 0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b;
const EKUBO_MAINNET_POSITIONS: felt252 = 0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067;
const STRK_MAINNET_TOKEN: felt252 = 0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d;
const USDC_MAINNET_TOKEN: felt252 = 0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb;
const PRAGMA_MAINNET_ORACLE: felt252 = 0x02a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b;
const KUBO_FIXED_SUPPLY: u128 = 1_000_000_000_000_000_000_000_000_000;
const KUBO_LAUNCH_FEE_STRK: u256 = 50_000_000_000_000_000_000;
const KUBO_POOL_FEE_1_PERCENT: u128 = 3402823669209384634633746074317682114;
const Q128: u256 = 0x100000000000000000000000000000000;
const PRICE_USD_E8_USDC_PEG: u128 = 100_000_000;
const MAX_ORACLE_AGE_SECONDS: u64 = 120;
// Require at least three fresh source observations; two-source medians can
// be skewed by a single outlier and are not accepted for opening-price setup.
const MIN_ORACLE_SOURCES: u32 = 3;
const MAX_SALT_ATTEMPTS: u32 = 256;
const CONTRACT_ADDRESS_PREFIX: felt252 = 0x535441524b4e45545f434f4e54524143545f41444452455353;
const L2_ADDRESS_UPPER_BOUND: u256 =
    0x7ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00;

#[starknet::interface]
pub trait IKuboFactory<TContractState> {
    fn launch(
        ref self: TContractState,
        name: ByteArray,
        symbol: ByteArray,
        quote_asset: ContractAddress,
        user_salt: felt252,
    ) -> (ContractAddress, u64, i129);

    fn get_owner(self: @TContractState) -> ContractAddress;
    fn get_treasury(self: @TContractState) -> ContractAddress;
    fn is_launched(self: @TContractState, token: ContractAddress) -> bool;
    fn get_launch_count(self: @TContractState) -> u64;
    fn get_buyback_burner(self: @TContractState) -> ContractAddress;
    fn get_twap_extension(self: @TContractState) -> ContractAddress;
    fn get_rewards_distributor(self: @TContractState, position_id: u64) -> ContractAddress;
    fn get_creator_fee_allocation(self: @TContractState, position_id: u64) -> (u16, u16, u16, ContractAddress, ContractAddress);
    fn set_treasury(ref self: TContractState, treasury: ContractAddress);
    fn collect_position_fees(ref self: TContractState, position_id: u64) -> (u128, u128);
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
    );
}

fn pow10(exponent: u32) -> u256 {
    let mut value = 1_u256;
    let mut i = 0_u32;
    while i < exponent {
        value *= 10;
        i += 1;
    };
    value
}

// Pedersen hash-on-elements: hash all values, then append the array length.
fn hash_on_elements(values: Span<felt252>) -> felt252 {
    let length: felt252 = values.len().into();
    let mut state = PedersenTrait::new(0);
    let mut remaining = values;
    while let Option::Some(value) = remaining.pop_front() {
        state = state.update(*value);
    };
    state = state.update(length);
    state.finalize()
}

fn predict_deployed_address(
    deployer: ContractAddress,
    salt: felt252,
    class_hash: ClassHash,
    constructor_calldata: Span<felt252>,
) -> ContractAddress {
    let calldata_hash = hash_on_elements(constructor_calldata);
    let mut elements: Array<felt252> = array![
        CONTRACT_ADDRESS_PREFIX,
        deployer.into(),
        salt,
        class_hash.into(),
        calldata_hash,
    ];
    let address_hash = hash_on_elements(elements.span());
    let address_u256: u256 = address_hash.into();
    let normalized = address_u256 % L2_ADDRESS_UPPER_BOUND;
    let normalized_felt: felt252 = normalized.try_into().expect('ADDRESS_NORMALIZE');
    normalized_felt.try_into().expect('ADDRESS_CAST')
}

fn normalize_price_e8(price: u128, decimals: u32) -> u128 {
    assert(price > 0, 'ORACLE_PRICE_ZERO');
    if decimals == 8 {
        price
    } else if decimals < 8 {
        let scaled: u256 = price.into() * pow10(8 - decimals);
        scaled.try_into().expect('PRICE_SCALE_OVERFLOW')
    } else {
        price / pow10(decimals - 8).try_into().expect('PRICE_SCALE_OVERFLOW')
    }
}

// Returns the floor tick whose sqrt ratio is at or below the target $0.000004
// opening price. Ekubo's tick spacing is 1, so no further alignment is needed.
fn opening_tick(quote_usd_price_e8: u128, quote_decimals: u32) -> i129 {
    assert(quote_usd_price_e8 > 0, 'QUOTE_PRICE_ZERO');
    assert(quote_decimals <= 18, 'QUOTE_DECIMALS');
    let quote_unit_adjustment = pow10(18 - quote_decimals);
    // $0.000004 * 1e8 = 400. In base units:
    // price(token1/token0) = 400 / (quoteUsdE8 * 10^(18-quoteDecimals)).
    let denominator: u256 = quote_usd_price_e8.into() * quote_unit_adjustment;
    let price_x128 = (400_u256 * Q128) / denominator;
    let sqrt_ratio: u256 = Sqrt::sqrt(price_x128 * Q128).into();
    sqrt_ratio_to_tick(sqrt_ratio)
}

#[starknet::contract]
pub mod KuboFactory {
    use super::{
        Bounds, ClassHash, ContractAddress, DataType, PoolKey, i129, IPragmaABIDispatcher,
        IPragmaABIDispatcherTrait, IERC20Dispatcher, IERC20DispatcherTrait,
        IQuoteTokenMetadataDispatcher, IQuoteTokenMetadataDispatcherTrait,
        IKuboTokenVerificationDispatcher, IKuboTokenVerificationDispatcherTrait,
        IKuboPositionCustodyDispatcher, IKuboPositionCustodyDispatcherTrait,
        IKuboTwapExtensionAdminDispatcher, IKuboTwapExtensionAdminDispatcherTrait,
        KUBO_FIXED_SUPPLY, KUBO_LAUNCH_FEE_STRK, KUBO_POOL_FEE_1_PERCENT,
        MAX_ORACLE_AGE_SECONDS, MAX_SALT_ATTEMPTS, Zero,
        MIN_ORACLE_SOURCES, PRICE_USD_E8_USDC_PEG, STARKNET_MAINNET_CHAIN_ID,
        EKUBO_MAINNET_CORE, EKUBO_MAINNET_POSITIONS, STRK_MAINNET_TOKEN,
        USDC_MAINNET_TOKEN, PRAGMA_MAINNET_ORACLE,
        SyscallResultTrait, get_block_timestamp, get_caller_address, get_contract_address,
        get_execution_info,
        max_liquidity_for_token0, max_tick, normalize_price_e8, opening_tick,
        predict_deployed_address, tick_to_sqrt_ratio, deploy_syscall,
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess, Serde,
    };

    #[storage]
    pub struct Storage {
        owner: ContractAddress,
        treasury: ContractAddress,
        token_class_hash: ClassHash,
        position_custody: ContractAddress,
        buyback_burner: ContractAddress,
        twap_extension: ContractAddress,
        rewards_distributor_class_hash: ClassHash,
        rewards_distributors: Map<u64, ContractAddress>,
        strk_token: ContractAddress,
        usdc_token: ContractAddress,
        pragma_oracle: ContractAddress,
        launch_count: u64,
        launched_tokens: Map<ContractAddress, bool>,
        used_launch_salts: Map<felt252, bool>,
        used_token_salts: Map<felt252, bool>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        TokenLaunched: TokenLaunched,
        TreasuryUpdated: TreasuryUpdated,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TokenLaunched {
        #[key]
        token: ContractAddress,
        creator: ContractAddress,
        name: ByteArray,
        symbol: ByteArray,
        quote_asset: ContractAddress,
        position_id: u64,
        initial_tick_mag: u128,
        initial_tick_negative: bool,
        token_supply: u128,
        token_amount_in_pool: u128,
        launch_fee_strk: u256,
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
        token_class_hash: ClassHash,
        position_custody_class_hash: ClassHash,
        buyback_burner_class_hash: ClassHash,
        rewards_distributor_class_hash: ClassHash,
        twap_extension_class_hash: ClassHash,
        ekubo_core: ContractAddress,
        ekubo_positions: ContractAddress,
        strk_token: ContractAddress,
        usdc_token: ContractAddress,
        pragma_oracle: ContractAddress,
    ) {
        // Refuse deployment on Sepolia, devnets, or any non-Mainnet chain.
        assert(get_execution_info().unbox().tx_info.chain_id == STARKNET_MAINNET_CHAIN_ID, 'MAINNET_ONLY');
        assert(!owner.is_zero(), 'OWNER_ZERO');
        assert(!treasury.is_zero(), 'TREASURY_ZERO');
        assert(token_class_hash.into() != 0, 'TOKEN_CLASS_ZERO');
        assert(position_custody_class_hash.into() != 0, 'CUSTODY_CLASS_ZERO');
        assert(buyback_burner_class_hash.into() != 0, 'BUYBACK_CLASS_ZERO');
        assert(rewards_distributor_class_hash.into() != 0, 'REWARDS_CLASS_ZERO');
        assert(twap_extension_class_hash.into() != 0, 'TWAP_CLASS_ZERO');
        assert(!ekubo_core.is_zero(), 'CORE_ZERO');
        assert(!ekubo_positions.is_zero(), 'POSITIONS_ZERO');
        assert(!strk_token.is_zero(), 'STRK_ZERO');
        assert(!usdc_token.is_zero(), 'USDC_ZERO');
        assert(ekubo_core.into() == EKUBO_MAINNET_CORE, 'EKUBO_CORE_MISMATCH');
        assert(ekubo_positions.into() == EKUBO_MAINNET_POSITIONS, 'POSITIONS_MISMATCH');
        assert(strk_token.into() == STRK_MAINNET_TOKEN, 'STRK_ADDRESS_MISMATCH');
        assert(usdc_token.into() == USDC_MAINNET_TOKEN, 'USDC_ADDRESS_MISMATCH');
        assert(strk_token != usdc_token, 'QUOTE_ASSETS_SAME');
        assert(
            IQuoteTokenMetadataDispatcher { contract_address: strk_token }.decimals() == 18,
            'STRK_DECIMALS',
        );
        assert(
            IQuoteTokenMetadataDispatcher { contract_address: usdc_token }.decimals() == 6,
            'USDC_DECIMALS',
        );
        assert(!pragma_oracle.is_zero(), 'PRAGMA_ZERO');
        assert(pragma_oracle.into() == PRAGMA_MAINNET_ORACLE, 'PRAGMA_ADDRESS_MISMATCH');
        self.owner.write(owner);
        self.treasury.write(treasury);
        self.token_class_hash.write(token_class_hash);
        self.rewards_distributor_class_hash.write(rewards_distributor_class_hash);

        // Deploy one passive, Kubo-specific TWAP extension for every launch
        // created by this factory. Its address becomes part of each pool key.
        let mut twap_calldata: Array<felt252> = array![];
        get_contract_address().serialize(ref twap_calldata);
        ekubo_core.serialize(ref twap_calldata);
        let (twap_extension_address, _) = deploy_syscall(
            twap_extension_class_hash,
            0x4b55424f5f545741505f455854454e53494f4e,
            twap_calldata.span(),
            false,
        ).unwrap_syscall();
        assert(!twap_extension_address.is_zero(), 'TWAP_DEPLOY_FAILED');
        self.twap_extension.write(twap_extension_address);

        let mut custody_calldata: Array<felt252> = array![];
        // Custody's privileged caller is this factory contract, not the
        // external factory owner EOA. Factory entrypoints enforce the EOA
        // authorization before forwarding privileged custody calls.
        get_contract_address().serialize(ref custody_calldata);
        treasury.serialize(ref custody_calldata);
        ekubo_core.serialize(ref custody_calldata);
        ekubo_positions.serialize(ref custody_calldata);
        twap_extension_address.serialize(ref custody_calldata);
        let (custody_address, _) = deploy_syscall(
            position_custody_class_hash,
            0x4b55424f5f504f534954494f4e5f435553544f4459,
            custody_calldata.span(),
            false,
        ).unwrap_syscall();
        assert(!custody_address.is_zero(), 'CUSTODY_DEPLOY_FAILED');
        IKuboTwapExtensionAdminDispatcher { contract_address: twap_extension_address }
            .set_custody(custody_address);
        self.position_custody.write(custody_address);

        let mut buyback_calldata: Array<felt252> = array![];
        owner.serialize(ref buyback_calldata);
        custody_address.serialize(ref buyback_calldata);
        ekubo_core.serialize(ref buyback_calldata);
        twap_extension_address.serialize(ref buyback_calldata);
        let (buyback_address, _) = deploy_syscall(
            buyback_burner_class_hash,
            0x4b55424f5f4255594241434b5f4255524e4552,
            buyback_calldata.span(),
            false,
        ).unwrap_syscall();
        assert(!buyback_address.is_zero(), 'BUYBACK_DEPLOY_FAILED');
        self.buyback_burner.write(buyback_address);
        IKuboPositionCustodyDispatcher { contract_address: custody_address }
            .set_buyback_burner(buyback_address);
        self.strk_token.write(strk_token);
        self.usdc_token.write(usdc_token);
        self.pragma_oracle.write(pragma_oracle);
        self.launch_count.write(0);
    }

    #[abi(embed_v0)]
    impl KuboFactoryImpl of super::IKuboFactory<ContractState> {
        fn launch(
            ref self: ContractState,
            name: ByteArray,
            symbol: ByteArray,
            quote_asset: ContractAddress,
            user_salt: felt252,
        ) -> (ContractAddress, u64, i129) {
            let creator = get_caller_address();
            assert(name.len() > 0 && name.len() <= 100, 'NAME_LENGTH');
            assert(symbol.len() > 0 && symbol.len() <= 10, 'SYMBOL_LENGTH');
            assert(user_salt != 0, 'SALT_ZERO');
            assert(!self.used_launch_salts.read(user_salt), 'SALT_ALREADY_USED');

            let strk_address = self.strk_token.read();
            let usdc_address = self.usdc_token.read();
            assert(
                (quote_asset == strk_address) | (quote_asset == usdc_address),
                'QUOTE_ASSET_DISABLED',
            );

            // STRK needs a fresh on-chain USD oracle value to preserve the
            // $4,000 opening market-cap target. Native USDC uses its $1 peg.
            let quote_metadata = IQuoteTokenMetadataDispatcher { contract_address: quote_asset };
            let expected_decimals: u8 = if quote_asset == strk_address { 18 } else { 6 };
            assert(quote_metadata.decimals() == expected_decimals, 'QUOTE_DECIMALS_MISMATCH');
            let quote_decimals: u32 = expected_decimals.into();
            let quote_usd_price_e8: u128 = if quote_asset == usdc_address {
                PRICE_USD_E8_USDC_PEG
            } else {
                let pragma = IPragmaABIDispatcher {
                    contract_address: self.pragma_oracle.read(),
                };
                let response = pragma.get_data_median(DataType::SpotEntry('STRK/USD'));
                let now = get_block_timestamp();
                assert(response.num_sources_aggregated >= MIN_ORACLE_SOURCES, 'ORACLE_SOURCES');
                assert(response.last_updated_timestamp <= now, 'ORACLE_FUTURE');
                assert(
                    now - response.last_updated_timestamp <= MAX_ORACLE_AGE_SECONDS,
                    'ORACLE_STALE',
                );
                if let Option::Some(expiration) = response.expiration_timestamp {
                    assert(expiration >= now, 'ORACLE_EXPIRED');
                };
                normalize_price_e8(response.price, response.decimals)
            };

            let initial_tick = opening_tick(quote_usd_price_e8, quote_decimals);
            let upper_tick = max_tick();
            let bounds = Bounds { lower: initial_tick, upper: upper_tick };

            // The token address must sort before the quote token. That makes
            // the launched token token0, allowing an active, token0-only
            // position at the inclusive lower boundary.
            let mut constructor_calldata: Array<felt252> = array![];
            name.serialize(ref constructor_calldata);
            symbol.serialize(ref constructor_calldata);
            get_contract_address().serialize(ref constructor_calldata);
            self.position_custody.read().serialize(ref constructor_calldata);
            let class_hash = self.token_class_hash.read();
            let mut candidate_salt = user_salt;
            let mut attempts = 0_u32;
            let mut candidate_address = predict_deployed_address(
                get_contract_address(),
                candidate_salt,
                class_hash,
                constructor_calldata.span(),
            );
            while ((candidate_address >= quote_asset) | self.used_token_salts.read(candidate_salt))
                & (attempts < MAX_SALT_ATTEMPTS) {
                candidate_salt += 1;
                attempts += 1;
                candidate_address = predict_deployed_address(
                    get_contract_address(),
                    candidate_salt,
                    class_hash,
                    constructor_calldata.span(),
                );
            };
            assert(candidate_address < quote_asset, 'TOKEN0_ADDRESS_SEARCH_FAILED');
            assert(!self.used_token_salts.read(candidate_salt), 'TOKEN_SALT_USED');
            self.used_launch_salts.write(user_salt, true);
            self.used_token_salts.write(candidate_salt, true);

            // Charge the independent 50 STRK creation fee. This is not pool
            // liquidity and no quote asset is taken from the creator.
            let strk = IERC20Dispatcher { contract_address: strk_address };
            assert(
                strk.transferFrom(creator, self.treasury.read(), KUBO_LAUNCH_FEE_STRK),
                'LAUNCH_FEE_TRANSFER',
            );

            let (token, _) = deploy_syscall(
                class_hash, candidate_salt, constructor_calldata.span(), false,
            ).unwrap_syscall();
            assert(token == candidate_address, 'TOKEN_ADDRESS_MISMATCH');
            let token_check = IKuboTokenVerificationDispatcher { contract_address: token };
            assert(token_check.totalSupply() == KUBO_FIXED_SUPPLY.into(), 'TOKEN_SUPPLY_MISMATCH');
            assert(token_check.decimals() == 18, 'TOKEN_DECIMALS_MISMATCH');
            assert(
                token_check.balanceOf(get_contract_address()) == KUBO_FIXED_SUPPLY.into(),
                'TOKEN_INITIAL_HOLDER_MISMATCH',
            );

            let token_dispatcher = IERC20Dispatcher { contract_address: token };
            assert(
                token_dispatcher.transfer(self.position_custody.read(), KUBO_FIXED_SUPPLY.into()),
                'TOKEN_TO_CUSTODY',
            );

            let pool_key = PoolKey {
                token0: token,
                token1: quote_asset,
                fee: KUBO_POOL_FEE_1_PERCENT,
                tick_spacing: 1,
                extension: self.twap_extension.read(),
            };
            let min_liquidity = max_liquidity_for_token0(
                tick_to_sqrt_ratio(initial_tick),
                tick_to_sqrt_ratio(upper_tick),
                KUBO_FIXED_SUPPLY,
            );
            assert(min_liquidity > 0, 'LIQUIDITY_ZERO');
            let custody = IKuboPositionCustodyDispatcher {
                contract_address: self.position_custody.read(),
            };
            let (position_id, token_amount_in_pool) = custody.create_locked_position(
                creator,
                token,
                pool_key,
                bounds,
                initial_tick,
                KUBO_FIXED_SUPPLY,
                0,
                min_liquidity,
            );

            let mut rewards_calldata: Array<felt252> = array![];
            get_contract_address().serialize(ref rewards_calldata);
            creator.serialize(ref rewards_calldata);
            self.position_custody.read().serialize(ref rewards_calldata);
            let (rewards_address, _) = deploy_syscall(
                self.rewards_distributor_class_hash.read(),
                position_id.into(),
                rewards_calldata.span(),
                false,
            ).unwrap_syscall();
            assert(!rewards_address.is_zero(), 'REWARDS_DEPLOY_FAILED');
            self.rewards_distributors.write(position_id, rewards_address);

            self.launched_tokens.write(token, true);
            let count = self.launch_count.read() + 1;
            self.launch_count.write(count);
            self.emit(
                TokenLaunched {
                    token,
                    creator,
                    name,
                    symbol,
                    quote_asset,
                    position_id,
                    initial_tick_mag: initial_tick.mag,
                    initial_tick_negative: initial_tick.sign,
                    token_supply: KUBO_FIXED_SUPPLY,
                    token_amount_in_pool,
                    launch_fee_strk: KUBO_LAUNCH_FEE_STRK,
                },
            );
            (token, position_id, initial_tick)
        }

        fn get_owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn get_treasury(self: @ContractState) -> ContractAddress {
            self.treasury.read()
        }

        fn is_launched(self: @ContractState, token: ContractAddress) -> bool {
            self.launched_tokens.read(token)
        }

        fn get_launch_count(self: @ContractState) -> u64 {
            self.launch_count.read()
        }

        fn get_buyback_burner(self: @ContractState) -> ContractAddress {
            self.buyback_burner.read()
        }

        fn get_twap_extension(self: @ContractState) -> ContractAddress {
            self.twap_extension.read()
        }

        fn get_rewards_distributor(self: @ContractState, position_id: u64) -> ContractAddress {
            self.rewards_distributors.read(position_id)
        }

        fn get_creator_fee_allocation(
            self: @ContractState, position_id: u64,
        ) -> (u16, u16, u16, ContractAddress, ContractAddress) {
            let custody = IKuboPositionCustodyDispatcher {
                contract_address: self.position_custody.read(),
            };
            custody.get_creator_fee_allocation(position_id)
        }

        fn collect_position_fees(
            ref self: ContractState, position_id: u64,
        ) -> (u128, u128) {
            let custody = IKuboPositionCustodyDispatcher {
                contract_address: self.position_custody.read(),
            };
            // Permissionless collection prevents a creator from blocking the
            // treasury share. The saved creator allocation still controls the
            // creator pot, and callers cannot redirect either recipient.
            custody.collect_position_fees(position_id)
        }

        fn execute_buyback(
            ref self: ContractState, position_id: u64,
        ) -> u128 {
            let custody = IKuboPositionCustodyDispatcher {
                contract_address: self.position_custody.read(),
            };
            // Permissionless execution is safe because the creator already
            // opted into the queued burn allocation; output is fixed to custody
            // and burned there, never sent to the caller.
            custody.execute_buyback(position_id)
        }

        fn execute_buyback_chunk(
            ref self: ContractState,
            position_id: u64,
            max_quote_amount: u128,
        ) -> u128 {
            assert(max_quote_amount > 0, 'BUYBACK_CHUNK_ZERO');
            let custody = IKuboPositionCustodyDispatcher {
                contract_address: self.position_custody.read(),
            };
            // Smaller caller-selected chunks let execution proceed safely
            // when the complete pending balance would exceed the TWAP guard.
            custody.execute_buyback_chunk(position_id, max_quote_amount)
        }

        fn set_creator_fee_allocation(
            ref self: ContractState,
            position_id: u64,
            creator_wallet_bps: u16,
            holder_rewards_bps: u16,
            burn_bps: u16,
        ) {
            let custody = IKuboPositionCustodyDispatcher {
                contract_address: self.position_custody.read(),
            };
            assert(
                get_caller_address() == custody.get_position_creator(position_id),
                'ONLY_CREATOR',
            );
            custody.set_creator_fee_allocation(
                position_id,
                creator_wallet_bps,
                holder_rewards_bps,
                burn_bps,
                self.rewards_distributors.read(position_id),
                self.buyback_burner.read(),
            );
        }

        fn set_treasury(ref self: ContractState, treasury: ContractAddress) {
            assert(get_caller_address() == self.owner.read(), 'ONLY_OWNER');
            assert(!treasury.is_zero(), 'TREASURY_ZERO');
            let previous_treasury = self.treasury.read();
            let custody = IKuboPositionCustodyDispatcher {
                contract_address: self.position_custody.read(),
            };
            custody.set_treasury(treasury);
            self.treasury.write(treasury);
            self.emit(TreasuryUpdated { previous_treasury, new_treasury: treasury });
        }
    }
}
