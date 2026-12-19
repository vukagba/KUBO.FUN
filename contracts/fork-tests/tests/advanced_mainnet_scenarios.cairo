use core::array::ArrayTrait;
use core::result::ResultTrait;
use core::serde::Serde;
use ekubo::interfaces::core::{ICoreDispatcher, ICoreDispatcherTrait};
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use ekubo::interfaces::router::{RouteNode, Swap, TokenAmount};
use ekubo::types::i129::i129;
use ekubo::types::keys::PoolKey;
use kubo_contracts::buyback_burner::{
    IKuboBuybackBurnerDispatcher, IKuboBuybackBurnerDispatcherTrait,
};
use kubo_contracts::factory::{
    IKuboFactoryDispatcher, IKuboFactoryDispatcherTrait,
    IKuboTokenVerificationDispatcher, IKuboTokenVerificationDispatcherTrait,
};
use kubo_contracts::twap_extension::{
    IKuboTwapExtensionDispatcher, IKuboTwapExtensionDispatcherTrait,
};
use kubo_contracts::rewards_distributor::{
    IKuboRewardsDistributorDispatcher, IKuboRewardsDistributorDispatcherTrait,
};
use kubo_mainnet_fork_tests::trader::{
    IKuboForkTraderDispatcher, IKuboForkTraderDispatcherTrait,
};
use snforge_std::{
    ContractClassTrait, CustomToken, DeclareResultTrait, Token, declare, set_balance,
    start_cheat_block_timestamp_global, stop_cheat_block_timestamp_global,
    start_cheat_caller_address, stop_cheat_caller_address,
};
use starknet::{ClassHash, ContractAddress, get_execution_info};

#[starknet::interface]
trait IAdvancedFactory<TContractState> {
    fn execute_buyback(ref self: TContractState, position_id: u64) -> u128;
}

#[starknet::interface]
trait IAdvancedTwap<TContractState> {
    fn get_average_tick_over_last(self: @TContractState, pool_key: PoolKey) -> i129;
}

#[starknet::interface]
trait IRouterForkTest<TContractState> {
    fn quote_multi_multihop_swap(
        self: @TContractState,
        swaps: Array<Swap>,
    ) -> Array<Array<ekubo::types::delta::Delta>>;
    fn multi_multihop_swap(
        ref self: TContractState,
        swaps: Array<Swap>,
    ) -> Array<Array<ekubo::types::delta::Delta>>;
    fn expires(self: @TContractState, at: u64);
    fn clear_minimum_to_recipient(
        self: @TContractState,
        token: ContractAddress,
        minimum: u256,
        recipient: ContractAddress,
    ) -> u256;
}

const SN_MAIN: felt252 = 0x534e5f4d41494e;
const EKUBO_CORE: felt252 =
    0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b;
const EKUBO_POSITIONS: felt252 =
    0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067;
const EKUBO_ROUTER: felt252 =
    0x0199741822c2dc722f6f605204f35e56dbc23bceed54818168c4c49e4fb8737e;
const STRK: felt252 =
    0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d;
const USDC: felt252 =
    0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb;
const PRAGMA: felt252 =
    0x02a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b;
const POOL_FEE_1_PERCENT: u128 = 3402823669209384634633746074317682114;
const CREATOR_FUNDING: u256 = 200_000_000_000_000_000_000;
const CREATOR_APPROVAL: u256 = 100_000_000_000_000_000_000;
const TRADER_STRK_FUNDING: u256 = 5_000_000_000_000_000_000_000;
const FIXED_SUPPLY: u256 = 1_000_000_000_000_000_000_000_000_000;
const START_TIME: u64 = 1_800_000_000;
const ONE_STRK: u128 = 1_000_000_000_000_000_000;
const LARGE_STRK_BUY: u128 = 3_000_000_000_000_000_000_000;
const BUYBACK_CHUNK: u128 = 500_000_000_000_000;

fn deploy_factory(owner: ContractAddress, treasury: ContractAddress) -> ContractAddress {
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

fn set_time(timestamp: u64) {
    stop_cheat_block_timestamp_global();
    start_cheat_block_timestamp_global(timestamp);
}

#[test]
#[fork("KUBO_MAINNET_PINNED")]
#[feature("safe_dispatcher")]
fn advanced_mainnet_buyback_twap_sell_and_usdc_scenarios() {
    assert(
        get_execution_info().unbox().tx_info.chain_id == SN_MAIN,
        'FORK_NOT_STARKNET_MAINNET',
    );

    // All time travel is confined to this fork test. The live Mainnet is untouched.
    start_cheat_block_timestamp_global(START_TIME);

    let creator: ContractAddress = 0x4111.try_into().unwrap();
    let owner: ContractAddress = 0x4222.try_into().unwrap();
    let treasury: ContractAddress = 0x4333.try_into().unwrap();
    let trader_address: ContractAddress = 0x4444.try_into().unwrap();
    let strk_address: ContractAddress = STRK.try_into().unwrap();
    let usdc_address: ContractAddress = USDC.try_into().unwrap();
    let core_address: ContractAddress = EKUBO_CORE.try_into().unwrap();

    let strk = IERC20Dispatcher { contract_address: strk_address };
    let usdc = IERC20Dispatcher { contract_address: usdc_address };
    set_balance(creator, CREATOR_FUNDING, Token::STRK);
    set_balance(trader_address, TRADER_STRK_FUNDING, Token::STRK);
    assert(strk.balanceOf(creator) == CREATOR_FUNDING, 'CREATOR_FUNDING');
    assert(strk.balanceOf(trader_address) == TRADER_STRK_FUNDING, 'TRADER_FUNDING');

    let factory_address = deploy_factory(owner, treasury);
    let factory = IKuboFactoryDispatcher { contract_address: factory_address };
    let factory_safe = IAdvancedFactorySafeDispatcher { contract_address: factory_address };

    start_cheat_caller_address(strk_address, creator);
    assert(strk.approve(factory_address, CREATOR_APPROVAL), 'STRK_APPROVAL');
    stop_cheat_caller_address(strk_address);

    start_cheat_caller_address(factory_address, creator);
    let (strk_token, strk_position_id, strk_tick) =
        factory.launch("Kubo advanced STRK", "KASTRK", strk_address, 0x2001);
    let (usdc_token, usdc_position_id, usdc_tick) =
        factory.launch("Kubo advanced USDC", "KAUSDC", usdc_address, 0x2002);
    factory.set_creator_fee_allocation(strk_position_id, 0, 0, 10_000);
    factory.set_creator_fee_allocation(usdc_position_id, 0, 10_000, 0);
    stop_cheat_caller_address(factory_address);

    assert(factory.get_launch_count() == 2, 'TWO_POOLS_LAUNCHED');
    assert(strk_tick.sign && strk_tick.mag == 9_903_493, 'STRK_OPENING_TICK');
    assert(usdc_tick.sign && usdc_tick.mag == 40_613_643, 'USDC_OPENING_TICK');
    assert(
        IKuboTokenVerificationDispatcher { contract_address: strk_token }.totalSupply()
            == FIXED_SUPPLY,
        'STRK_FIXED_SUPPLY',
    );

    let twap_address = factory.get_twap_extension();
    let twap_safe = IAdvancedTwapSafeDispatcher { contract_address: twap_address };
    let twap = IKuboTwapExtensionDispatcher { contract_address: twap_address };
    let strk_pool = PoolKey {
        token0: strk_token,
        token1: strk_address,
        fee: POOL_FEE_1_PERCENT,
        tick_spacing: 1,
        extension: twap_address,
    };
    let usdc_pool = PoolKey {
        token0: usdc_token,
        token1: usdc_address,
        fee: POOL_FEE_1_PERCENT,
        tick_spacing: 1,
        extension: twap_address,
    };

    // Exercise the deployed Ekubo Router itself against Kubo's custom TWAP pool.
    // This mirrors the frontend's quote -> transfer -> multi-hop swap -> clear flow.
    let router_address: ContractAddress = EKUBO_ROUTER.try_into().unwrap();
    let router = IRouterForkTestDispatcher { contract_address: router_address };
    let buy_quote = router.quote_multi_multihop_swap(array![Swap {
        route: array![RouteNode { pool_key: strk_pool, sqrt_ratio_limit: 0, skip_ahead: 0 }],
        token_amount: TokenAmount {
            token: strk_address,
            amount: i129 { mag: ONE_STRK, sign: false },
        },
    }]);
    let buy_delta = buy_quote.at(0).at(0);
    assert(!(*buy_delta.amount1.sign) && *buy_delta.amount1.mag == ONE_STRK, 'ROUTER_BUY_QUOTE_INPUT');
    assert(*buy_delta.amount0.sign && *buy_delta.amount0.mag > 0, 'ROUTER_BUY_QUOTE_OUTPUT');
    let trader_token = IERC20Dispatcher { contract_address: strk_token };
    let token_before_router_buy = trader_token.balanceOf(trader_address);
    let quote_before_router_buy = strk.balanceOf(trader_address);
    start_cheat_caller_address(strk_address, trader_address);
    assert(strk.transfer(router_address, ONE_STRK.into()), 'ROUTER_BUY_FUNDING');
    stop_cheat_caller_address(strk_address);
    router.expires(START_TIME + 120);
    router.multi_multihop_swap(array![Swap {
        route: array![RouteNode { pool_key: strk_pool, sqrt_ratio_limit: 0, skip_ahead: 0 }],
        token_amount: TokenAmount {
            token: strk_address,
            amount: i129 { mag: ONE_STRK, sign: false },
        },
    }]);
    let router_buy_minimum: u256 = ((*buy_delta.amount0.mag).into() * 9_500_u256) / 10_000_u256;
    let router_buy_output = router.clear_minimum_to_recipient(
        strk_token, router_buy_minimum, trader_address,
    );
    router.clear_minimum_to_recipient(strk_address, 0, trader_address);
    assert(router_buy_output >= router_buy_minimum, 'ROUTER_BUY_MINIMUM');
    assert(
        trader_token.balanceOf(trader_address) == token_before_router_buy + router_buy_output,
        'ROUTER_BUY_TOKEN_DELTA',
    );
    assert(
        strk.balanceOf(trader_address) + ONE_STRK.into() == quote_before_router_buy,
        'ROUTER_BUY_QUOTE_DELTA',
    );

    let router_sell_amount: u128 = (router_buy_output.try_into().unwrap()) / 10;
    let sell_quote = router.quote_multi_multihop_swap(array![Swap {
        route: array![RouteNode { pool_key: strk_pool, sqrt_ratio_limit: 0, skip_ahead: 0 }],
        token_amount: TokenAmount {
            token: strk_token,
            amount: i129 { mag: router_sell_amount, sign: false },
        },
    }]);
    let sell_delta = sell_quote.at(0).at(0);
    assert(!(*sell_delta.amount0.sign) && *sell_delta.amount0.mag == router_sell_amount, 'ROUTER_SELL_QUOTE_INPUT');
    assert(*sell_delta.amount1.sign && *sell_delta.amount1.mag > 0, 'ROUTER_SELL_QUOTE_OUTPUT');
    let quote_before_router_sell = strk.balanceOf(trader_address);
    start_cheat_caller_address(strk_token, trader_address);
    assert(trader_token.transfer(router_address, router_sell_amount.into()), 'ROUTER_SELL_FUNDING');
    stop_cheat_caller_address(strk_token);
    router.expires(START_TIME + 120);
    router.multi_multihop_swap(array![Swap {
        route: array![RouteNode { pool_key: strk_pool, sqrt_ratio_limit: 0, skip_ahead: 0 }],
        token_amount: TokenAmount {
            token: strk_token,
            amount: i129 { mag: router_sell_amount, sign: false },
        },
    }]);
    let router_sell_minimum: u256 = ((*sell_delta.amount1.mag).into() * 9_500_u256) / 10_000_u256;
    let router_sell_output = router.clear_minimum_to_recipient(
        strk_address, router_sell_minimum, trader_address,
    );
    router.clear_minimum_to_recipient(strk_token, 0, trader_address);
    assert(router_sell_output >= router_sell_minimum, 'ROUTER_SELL_MINIMUM');
    assert(
        strk.balanceOf(trader_address) == quote_before_router_sell + router_sell_output,
        'ROUTER_SELL_QUOTE_DELTA',
    );

    // A newly initialized pool must not pretend it has a full 30-minute history.
    let early_twap = twap_safe.get_average_tick_over_last(strk_pool);
    assert(early_twap.is_err(), 'TWAP_HISTORY_SHORT');

    let trader_class = declare("KuboForkTrader").unwrap().contract_class();
    let mut trader_calldata: Array<felt252> = array![];
    core_address.serialize(ref trader_calldata);
    let (trader_contract, _) = trader_class.deploy(@trader_calldata).unwrap();
    let trader = IKuboForkTraderDispatcher { contract_address: trader_contract };
    set_balance(trader_contract, TRADER_STRK_FUNDING, Token::STRK);

    // Buy and then sell on the real STRK pool, checking both sides of the balance movement.
    set_time(START_TIME + 60);
    let token_before_buy = IERC20Dispatcher { contract_address: strk_token }.balanceOf(trader_contract);
    let quote_before_buy = strk.balanceOf(trader_contract);
    let (strk_bought, strk_spent) = trader.buy(strk_pool, ONE_STRK, trader_contract);
    assert(strk_spent == ONE_STRK && strk_bought > 0, 'STRK_BUY_EXECUTION');
    assert(
        IERC20Dispatcher { contract_address: strk_token }.balanceOf(trader_contract)
            == token_before_buy + strk_bought.into(),
        'STRK_BUY_TOKEN_DELTA',
    );
    assert(strk.balanceOf(trader_contract) + strk_spent.into() == quote_before_buy, 'STRK_BUY_QUOTE_DELTA');

    let sell_amount = strk_bought / 10;
    let quote_before_sell = strk.balanceOf(trader_contract);
    let (strk_sell_output, strk_sell_input) = trader.sell(strk_pool, sell_amount, trader_contract);
    assert(strk_sell_input == sell_amount && strk_sell_output > 0, 'STRK_SELL_EXECUTION');
    assert(strk.balanceOf(trader_contract) == quote_before_sell + strk_sell_output.into(), 'STRK_SELL_QUOTE_DELTA');

    // A short-lived, large buy moves spot sharply. The 30-minute TWAP should remain
    // much closer to the pre-manipulation history than to the manipulated spot.
    set_time(START_TIME + 1_799);
    let (large_bought, large_spent) = trader.buy(strk_pool, LARGE_STRK_BUY, trader_contract);
    assert(large_spent == LARGE_STRK_BUY && large_bought > 0, 'LARGE_STRK_BUY');
    let core = ICoreDispatcher { contract_address: core_address };
    let manipulated_spot = core.get_pool_price(strk_pool).tick;

    set_time(START_TIME + 1_800);
    let average_tick = twap.get_average_tick_over_last(strk_pool);
    assert(
        average_tick.sign && manipulated_spot.sign && average_tick.mag > manipulated_spot.mag,
        'TWAP_SPOT_RESISTANCE',
    );

    // The large swap generated quote fees. With 100% of the creator pot allocated
    // to buyback, collecting fees queues real STRK in the burner.
    factory.collect_position_fees(strk_position_id);
    let burner_address = factory.get_buyback_burner();
    let burner = IKuboBuybackBurnerDispatcher { contract_address: burner_address };
    let queued_before = burner.get_pending_buyback(strk_address, strk_token);
    assert(queued_before > 0, 'BUYBACK_NOT_QUEUED');

    // The spot/TWAP divergence must trip the 5% minimum-output guard, and the
    // reverted execution must leave the queued quote balance unchanged.
    let failed_buyback = factory_safe.execute_buyback(strk_position_id);
    match failed_buyback {
        Result::Err(data) => {
            assert(data.len() > 0, 'BUYBACK_EMPTY_REVERT');
            assert(*data.at(0) == 'BUYBACK_MIN_OUTPUT_NOT_MET', 'BUYBACK_WRONG_REVERT_REASON');
        },
        Result::Ok(_) => assert(false, 'BUYBACK_GUARD_NOT_TRIGGERED'),
    };
    assert(
        burner.get_pending_buyback(strk_address, strk_token) == queued_before,
        'BUYBACK_QUEUE_PRESERVED',
    );

    // After the manipulated spot has persisted for a complete new 30-minute
    // window, the TWAP catches up and the same queued buyback should execute.
    set_time(START_TIME + 3_600);
    let supply_before_burn = IKuboTokenVerificationDispatcher {
        contract_address: strk_token,
    }.totalSupply();
    let burned = factory.execute_buyback(strk_position_id);
    assert(burned > 0, 'FULL_BUYBACK_NO_TOKENS_BURNED');
    assert(
        IKuboTokenVerificationDispatcher { contract_address: strk_token }.totalSupply()
            == supply_before_burn - burned.into(),
        'BUYBACK_DID_NOT_BURN_SUPPLY',
    );
    let queued_after_full = burner.get_pending_buyback(strk_address, strk_token);
    assert(queued_after_full < queued_before, 'FULL_BUYBACK_QUEUE_REDUCED');

    // Create a second fee queue, then execute only a caller-bounded chunk.
    set_time(START_TIME + 3_601);
    let (small_bought, small_spent) = trader.buy(strk_pool, ONE_STRK, trader_contract);
    assert(small_bought > 0 && small_spent == ONE_STRK, 'SECOND_STRK_BUY');
    factory.collect_position_fees(strk_position_id);
    let queued_before_chunk = burner.get_pending_buyback(strk_address, strk_token);
    assert(queued_before_chunk > 0, 'CHUNK_QUEUE_EMPTY');

    set_time(START_TIME + 5_401);
    let supply_before_chunk = IKuboTokenVerificationDispatcher {
        contract_address: strk_token,
    }.totalSupply();
    let chunk_burned = factory.execute_buyback_chunk(strk_position_id, BUYBACK_CHUNK);
    assert(chunk_burned > 0, 'CHUNK_BUYBACK_NO_BURN');
    assert(
        IKuboTokenVerificationDispatcher { contract_address: strk_token }.totalSupply()
            == supply_before_chunk - chunk_burned.into(),
        'CHUNK_BUYBACK_NOT_BURNED',
    );
    let queued_after_chunk = burner.get_pending_buyback(strk_address, strk_token);
    assert(
        queued_after_chunk < queued_before_chunk,
        'CHUNK_PENDING_REDUCED',
    );

    // Fund the test trader with real forked USDC storage using Foundry's custom
    // ERC-20 balance cheatcode; this does not mint or transfer Mainnet USDC.
    let custom_usdc = Token::Custom(
        CustomToken {
            contract_address: usdc_address,
            balances_variable_selector: selector!("balances"),
        },
    );
    set_balance(trader_contract, 1_000_000_000, custom_usdc);
    let usdc_before_buy = usdc.balanceOf(trader_contract);
    assert(usdc_before_buy == 1_000_000_000, 'USDC_FORK_FUNDING');
    let (usdc_bought, usdc_spent) = trader.buy(usdc_pool, 1_000_000, trader_contract);
    assert(usdc_spent == 1_000_000 && usdc_bought > 0, 'NATIVE_USDC_BUY');
    let usdc_after_buy = usdc.balanceOf(trader_contract);
    assert(usdc_after_buy + usdc_spent.into() == usdc_before_buy, 'USDC_BUY_BALANCE_DELTA');

    let usdc_sell_amount = usdc_bought / 10;
    let (usdc_sell_output, usdc_sell_input) =
        trader.sell(usdc_pool, usdc_sell_amount, trader_contract);
    assert(usdc_sell_input == usdc_sell_amount && usdc_sell_output > 0, 'NATIVE_USDC_SELL');
    assert(
        usdc.balanceOf(trader_contract) == usdc_after_buy + usdc_sell_output.into(),
        'USDC_SELL_BALANCE_DELTA',
    );

    // Exercise the creator-funded holder-reward path on the native-USDC pool.
    let rewards_address = factory.get_rewards_distributor(usdc_position_id);
    let rewards = IKuboRewardsDistributorDispatcher { contract_address: rewards_address };
    factory.collect_position_fees(usdc_position_id);
    let funded_rewards = rewards.get_undistributed(usdc_address);
    assert(funded_rewards > 0, 'USDC_HOLDER_REWARDS_NOT_FUNDED');

    start_cheat_caller_address(rewards_address, creator);
    let reward_epoch = rewards.start_distribution(usdc_address);
    rewards.set_claimable(usdc_address, reward_epoch, trader_contract, funded_rewards);
    stop_cheat_caller_address(rewards_address);
    assert(
        rewards.get_epoch_allocated(usdc_address, reward_epoch) == funded_rewards,
        'USDC_HOLDER_REWARDS_ALLOCATION',
    );

    let holder_usdc_before_claim = usdc.balanceOf(trader_contract);
    start_cheat_caller_address(rewards_address, trader_contract);
    let claimed_rewards = rewards.claim_next_batch(usdc_address, 50);
    stop_cheat_caller_address(rewards_address);
    assert(claimed_rewards == funded_rewards, 'USDC_HOLDER_REWARDS_CLAIM');
    assert(
        usdc.balanceOf(trader_contract) == holder_usdc_before_claim + funded_rewards.into(),
        'USDC_HOLDER_REWARDS_BALANCE',
    );
    assert(
        rewards.get_claimable_total(usdc_address, trader_contract) == 0,
        'USDC_HOLDER_CLAIMABLE_NOT_CLEARED',
    );

    stop_cheat_block_timestamp_global();
}
