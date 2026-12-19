use core::serde::Serde;
use ekubo::interfaces::core::{ICoreDispatcher, ICoreDispatcherTrait};
use ekubo::interfaces::positions::{IPositionsDispatcher, IPositionsDispatcherTrait};
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use ekubo::types::bounds::Bounds;
use ekubo::types::keys::PoolKey;
use ekubo::math::ticks::max_tick;
use kubo_mainnet_fork_tests::trader::{IKuboForkTraderDispatcher, IKuboForkTraderDispatcherTrait};
use kubo_contracts::factory::{
    IKuboFactoryDispatcher, IKuboFactoryDispatcherTrait,
    IKuboTokenVerificationDispatcher, IKuboTokenVerificationDispatcherTrait,
};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, Token, declare, set_balance,
    start_cheat_caller_address, stop_cheat_caller_address,
};
use starknet::{ClassHash, ContractAddress, get_execution_info};

const SN_MAIN: felt252 = 0x534e5f4d41494e;
const EKUBO_CORE: felt252 =
    0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b;
const EKUBO_POSITIONS: felt252 =
    0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067;
const STRK: felt252 =
    0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d;
const USDC: felt252 =
    0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb;
const PRAGMA: felt252 =
    0x02a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b;
const POOL_FEE_1_PERCENT: u128 = 3402823669209384634633746074317682114;
const LAUNCH_FEE: u256 = 50_000_000_000_000_000_000;
const CREATOR_STRK_FUNDING: u256 = 200_000_000_000_000_000_000;
const APPROVAL: u256 = 100_000_000_000_000_000_000;
const FIXED_SUPPLY: u256 = 1_000_000_000_000_000_000_000_000_000;

fn deploy_factory(
    owner: ContractAddress,
    treasury: ContractAddress,
) -> ContractAddress {
    let token_class = declare("KuboToken").unwrap().contract_class();
    let custody_class = declare("KuboPositionCustody").unwrap().contract_class();
    let burner_class = declare("KuboBuybackBurner").unwrap().contract_class();
    let rewards_class = declare("KuboRewardsDistributor").unwrap().contract_class();
    let twap_class = declare("KuboTwapExtension").unwrap().contract_class();
    let factory_class = declare("KuboFactory").unwrap().contract_class();

    let core: ContractAddress = EKUBO_CORE.try_into().unwrap();
    let positions: ContractAddress = EKUBO_POSITIONS.try_into().unwrap();
    let strk: ContractAddress = STRK.try_into().unwrap();
    let usdc: ContractAddress = USDC.try_into().unwrap();
    let pragma: ContractAddress = PRAGMA.try_into().unwrap();

    let mut calldata: Array<felt252> = array![];
    owner.serialize(ref calldata);
    treasury.serialize(ref calldata);
    let token_hash: ClassHash = *token_class.class_hash;
    let custody_hash: ClassHash = *custody_class.class_hash;
    let burner_hash: ClassHash = *burner_class.class_hash;
    let rewards_hash: ClassHash = *rewards_class.class_hash;
    let twap_hash: ClassHash = *twap_class.class_hash;
    token_hash.serialize(ref calldata);
    custody_hash.serialize(ref calldata);
    burner_hash.serialize(ref calldata);
    rewards_hash.serialize(ref calldata);
    twap_hash.serialize(ref calldata);
    core.serialize(ref calldata);
    positions.serialize(ref calldata);
    strk.serialize(ref calldata);
    usdc.serialize(ref calldata);
    pragma.serialize(ref calldata);

    let (factory_address, _) = factory_class.deploy(@calldata).unwrap();
    factory_address
}

#[test]
#[fork("KUBO_MAINNET_PINNED")]
fn factory_deploys_and_launches_strk_and_usdc_pools_on_real_ekubo() {
    assert(
        get_execution_info().unbox().tx_info.chain_id == SN_MAIN,
        'FORK_NOT_STARKNET_MAINNET',
    );

    let creator: ContractAddress = 0x1111.try_into().unwrap();
    let owner: ContractAddress = 0x2222.try_into().unwrap();
    let treasury: ContractAddress = 0x3333.try_into().unwrap();
    let strk_address: ContractAddress = STRK.try_into().unwrap();
    let usdc_address: ContractAddress = USDC.try_into().unwrap();
    let positions_address: ContractAddress = EKUBO_POSITIONS.try_into().unwrap();

    let strk = IERC20Dispatcher { contract_address: strk_address };
    let factory_address = deploy_factory(owner, treasury);
    let factory = IKuboFactoryDispatcher { contract_address: factory_address };

    // Fund only the isolated fork account. No Mainnet balance or wallet is touched.
    set_balance(creator, CREATOR_STRK_FUNDING, Token::STRK);
    set_balance(treasury, 0, Token::STRK);
    assert(strk.balanceOf(creator) >= CREATOR_STRK_FUNDING, 'FORK_STRK_FUNDING_FAILED');

    start_cheat_caller_address(strk_address, creator);
    assert(strk.approve(factory_address, APPROVAL), 'STRK_APPROVAL_FAILED');
    stop_cheat_caller_address(strk_address);

    start_cheat_caller_address(factory_address, creator);
    let (strk_token, strk_position_id, strk_tick) =
        factory.launch("Kubo fork STRK", "KSTRK", strk_address, 0x1001);
    let (usdc_token, usdc_position_id, usdc_tick) =
        factory.launch("Kubo fork USDC", "KUSDC", usdc_address, 0x1002);
    stop_cheat_caller_address(factory_address);

    assert(factory.get_launch_count() == 2, 'LAUNCH_COUNT');
    assert(factory.is_launched(strk_token), 'STRK_NOT_REGISTERED');
    assert(factory.is_launched(usdc_token), 'USDC_NOT_REGISTERED');
    assert(strk_token < strk_address, 'STRK_TOKEN_ORDER');
    assert(usdc_token < usdc_address, 'USDC_TOKEN_ORDER');
    assert(strk_tick.sign && strk_tick.mag == 9_903_493, 'STRK_OPENING_TICK');
    assert(usdc_tick.sign && usdc_tick.mag == 40_613_643, 'USDC_OPENING_TICK');

    let strk_supply = IKuboTokenVerificationDispatcher {
        contract_address: strk_token,
    }.totalSupply();
    let usdc_supply = IKuboTokenVerificationDispatcher {
        contract_address: usdc_token,
    }.totalSupply();
    assert(strk_supply == FIXED_SUPPLY, 'STRK_FIXED_SUPPLY');
    assert(usdc_supply == FIXED_SUPPLY, 'USDC_FIXED_SUPPLY');

    // Positions holds only rounding dust after deposit. Measure the actual
    // deposited principal from the position accounting, not its residual
    // ERC-20 balance.
    let positions = IPositionsDispatcher { contract_address: positions_address };
    let strk_bounds = Bounds { lower: strk_tick, upper: max_tick() };
    let usdc_bounds = Bounds { lower: usdc_tick, upper: max_tick() };
    let strk_deposited = positions.get_token_info(
        strk_position_id,
        PoolKey {
            token0: strk_token,
            token1: strk_address,
            fee: POOL_FEE_1_PERCENT,
            tick_spacing: 1,
            extension: factory.get_twap_extension(),
        },
        strk_bounds,
    ).amount0;
    let usdc_deposited = positions.get_token_info(
        usdc_position_id,
        PoolKey {
            token0: usdc_token,
            token1: usdc_address,
            fee: POOL_FEE_1_PERCENT,
            tick_spacing: 1,
            extension: factory.get_twap_extension(),
        },
        usdc_bounds,
    ).amount0;
    assert(
        strk_deposited.into() * 10_000_u256 >= FIXED_SUPPLY * 9_500_u256,
        'STRK_POS_ALLOC_LOW',
    );
    assert(
        usdc_deposited.into() * 10_000_u256 >= FIXED_SUPPLY * 9_500_u256,
        'USDC_POS_ALLOC_LOW',
    );

    let twap = factory.get_twap_extension();
    let core: ContractAddress = EKUBO_CORE.try_into().unwrap();
    let core_dispatcher = ICoreDispatcher { contract_address: core };
    let strk_pool = PoolKey {
        token0: strk_token,
        token1: strk_address,
        fee: POOL_FEE_1_PERCENT,
        tick_spacing: 1,
        extension: twap,
    };
    let usdc_pool = PoolKey {
        token0: usdc_token,
        token1: usdc_address,
        fee: POOL_FEE_1_PERCENT,
        tick_spacing: 1,
        extension: twap,
    };
    assert(
        core_dispatcher.get_pool_price(strk_pool).tick == strk_tick,
        'STRK_EKUBO_POOL_NOT_INITIALIZED',
    );
    assert(
        core_dispatcher.get_pool_price(usdc_pool).tick == usdc_tick,
        'USDC_EKUBO_POOL_NOT_INITIALIZED',
    );

    // Execute a real exact-input swap through Ekubo Core. The helper and its
    // STRK balance exist only in this pinned fork state.
    let trader_class = declare("KuboForkTrader").unwrap().contract_class();
    let mut trader_calldata: Array<felt252> = array![];
    core.serialize(ref trader_calldata);
    let (trader_address, _) = trader_class.deploy(@trader_calldata).unwrap();
    set_balance(trader_address, 1_000_000_000_000_000_000, Token::STRK);
    let token_before = IERC20Dispatcher { contract_address: strk_token }.balanceOf(trader_address);
    let quote_before = strk.balanceOf(trader_address);
    let trader = IKuboForkTraderDispatcher { contract_address: trader_address };
    let (bought, spent) = trader.buy(strk_pool, 1_000_000_000_000_000_000, trader_address);
    assert(spent == 1_000_000_000_000_000_000, 'STRK_SWAP_INPUT');
    // The exact output is determined by the pinned Mainnet Core state and
    // its integer rounding. Assert a conservative price-impact band instead
    // of freezing one guessed output amount.
    assert(bought >= 10_000_000_000_000_000_000_000, 'STRK_REAL_EKUBO_OUTPUT_TOO_LOW');
    assert(bought <= 30_000_000_000_000_000_000_000, 'STRK_REAL_EKUBO_OUTPUT_TOO_HIGH');
    assert(
        IERC20Dispatcher { contract_address: strk_token }.balanceOf(trader_address)
            == token_before + bought.into(),
        'STRK_BUYER_TOKEN_BALANCE_DELTA',
    );
    assert(
        strk.balanceOf(trader_address) + spent.into() == quote_before,
        'STRK_BUYER_QUOTE_BALANCE_DELTA',
    );

    assert(
        strk.balanceOf(treasury) >= LAUNCH_FEE * 2,
        'LAUNCH_FEES_NOT_PAID_IN_STRK',
    );

    let positions = IPositionsDispatcher { contract_address: positions_address };
    let bounds = Bounds { lower: strk_tick, upper: max_tick() };
    let gross_strk_fee = positions.get_token_info(strk_position_id, strk_pool, bounds).fees1;
    assert(gross_strk_fee == 10_000_000_000_000_000, 'STRK_GROSS_EKUBO_FEE');

    // Positions retains Ekubo's 20% protocol share; Kubo distributes the
    // remaining 80% 50/50 between creator and treasury (40% gross each).
    let creator_before_fees = strk.balanceOf(creator);
    let treasury_before_fees = strk.balanceOf(treasury);
    let (net_token0, net_strk) = factory.collect_position_fees(strk_position_id);
    assert(net_token0 == 0, 'UNEXPECTED_TOKEN0_FEES');
    assert(net_strk == 8_000_000_000_000_000, 'EKUBO_PROTOCOL_FEE_NOT_DEDUCTED');
    assert(
        strk.balanceOf(creator) == creator_before_fees + 4_000_000_000_000_000,
        'CREATOR_FEE_SHARE',
    );
    assert(
        strk.balanceOf(treasury) == treasury_before_fees + 4_000_000_000_000_000,
        'TREASURY_FEE_SHARE',
    );

    let strk_rewards = factory.get_rewards_distributor(strk_position_id);
    let usdc_rewards = factory.get_rewards_distributor(usdc_position_id);
    assert(strk_rewards.into() != 0, 'STRK_REWARDS_NOT_DEPLOYED');
    assert(usdc_rewards.into() != 0, 'USDC_REWARDS_NOT_DEPLOYED');
    assert(strk_rewards != usdc_rewards, 'REWARDS_DISTRIBUTORS_SHARED');
}
