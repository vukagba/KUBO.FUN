use snforge_std::{
    ContractClassTrait,
    DeclareResultTrait,
    declare,
    start_cheat_caller_address,
    stop_cheat_caller_address,
};
use crate::portfolio_smart_account_manager::{
    IPortfolioSmartAccountManagerDispatcher,
    IPortfolioSmartAccountManagerDispatcherTrait,
};

use core::hash::HashStateTrait;
use core::pedersen::PedersenTrait;
use ekubo::types::i129::i129;
use ekubo::types::keys::PoolKey;
use crate::twap_math::{average_tick, interpolate_tick_cumulative, is_price_moving_swap, lower_bound_step, oldest_observation_index, observation_slot, should_record_observation, should_record_swap};
use crate::rewards_distributor::eligible_claim_epoch_end;
use crate::twap_extension::is_authorized_pool_initializer;
use crate::session_policy::{daily_spend_is_within_limit, is_only_self_trade_call, trade_is_within_policy};
use crate::factory::{opening_sqrt_ratio, opening_tick, predict_deployed_address};
use ekubo::math::ticks::{max_tick, tick_to_sqrt_ratio};
use ekubo::math::max_liquidity::max_liquidity_for_token0;
use ekubo::math::delta::amount0_delta;
use ekubo::math::swap::swap_result;
use ekubo::math::ticks::max_sqrt_ratio;
use ekubo::math::ticks::min_sqrt_ratio;
use starknet::{ClassHash, ContractAddress};
use core::traits::TryInto;

#[test]
fn twap_weights_each_tick_by_elapsed_time() {
    // Tick 100 for 600 seconds, 200 for 300 seconds, then 300 for 900 seconds.
    let cumulative_start = i129 { mag: 0, sign: false };
    let cumulative_600 = i129 { mag: 60_000, sign: false };
    let cumulative_900 = i129 { mag: 120_000, sign: false };
    let cumulative_1800 = i129 { mag: 390_000, sign: false };

    assert(
        average_tick(cumulative_start, cumulative_1800, 0, 1_800).mag == 216,
        'WRONG_TIME_WEIGHTED_AVERAGE',
    );
    assert(
        average_tick(cumulative_600, cumulative_900, 600, 900).mag == 200,
        'WRONG_INTERVAL_AVERAGE',
    );
}

#[test]
fn twap_interpolates_cumulative_tick_at_window_boundary() {
    // Tick 200 accrues from timestamp 600 through timestamp 900.
    let interpolated = interpolate_tick_cumulative(
        i129 { mag: 60_000, sign: false },
        i129 { mag: 120_000, sign: false },
        600,
        900,
        750,
    );
    assert(interpolated.mag == 90_000, 'WRONG_CUMULATIVE_INTERPOLATION');
}

#[test]
fn twap_keeps_same_timestamp_swaps_out_of_elapsed_history() {
    assert(!should_record_observation(1_000, 1_000), 'SAME_TIMESTAMP_RECORDED');
    assert(should_record_observation(1_000, 1_001), 'NEW_TIMESTAMP_NOT_RECORDED');
}

#[test]
fn twap_observation_ring_retains_latest_8192_entries_in_order() {
    let capacity = 8_192_u64;
    assert(oldest_observation_index(8_191, capacity) == 0, 'RING_BEFORE_CAPACITY');
    assert(oldest_observation_index(8_192, capacity) == 0, 'RING_AT_CAPACITY');
    assert(oldest_observation_index(8_193, capacity) == 1, 'RING_FIRST_OVERFLOW');

    let count = 8_195_u64;
    let oldest = oldest_observation_index(count, capacity);
    assert(oldest == 3, 'RING_OLDEST_ABSOLUTE_INDEX');
    assert(observation_slot(oldest, capacity) == 3, 'RING_OLDEST_SLOT');
    assert(observation_slot(count - 1, capacity) == 2, 'RING_NEWEST_SLOT');
    assert(observation_slot(oldest + capacity - 1, capacity) == 2, 'RING_LAST_RETAINED_SLOT');
    assert(observation_slot(count, capacity) == 3, 'RING_NEXT_WRITE_SLOT');
}

#[test]
fn twap_lower_bound_search_terminates_with_two_observations() {
    let mut low = 0_u64;
    let mut high = 2_u64;
    while low < high {
        let middle = low + (high - low) / 2;
        let candidate = if middle == 0 { 100_u64 } else { 200_u64 };
        let (next_low, next_high) = lower_bound_step(low, high, candidate, 100);
        low = next_low;
        high = next_high;
    };
    assert(low == 1, 'LOWER_BOUND_TWO_ITEM_RESULT');
}

#[test]
fn twap_preserves_negative_tick_direction() {
    let negative_cumulative = i129 { mag: 18_000, sign: true };
    let average = average_tick(
        i129 { mag: 0, sign: false },
        negative_cumulative,
        0,
        180,
    );
    assert(average.sign && average.mag == 100, 'NEGATIVE_AVERAGE_DIRECTION');

    let interpolated = interpolate_tick_cumulative(
        i129 { mag: 0, sign: false },
        i129 { mag: 30_000, sign: true },
        0,
        300,
        150,
    );
    assert(interpolated.sign && interpolated.mag == 15_000, 'NEG_INTERP');
}

#[test]
fn twap_ignores_zero_amount_price_reads() {
    assert(!should_record_swap(0, 1_000, 1_001), 'ZERO_SWAP_RECORDED');
    assert(!should_record_swap(0, 1_000, 1_000), 'ZERO_SWAP_SAME_TIME');
    assert(should_record_swap(1, 1_000, 1_001), 'REAL_SWAP_NOT_RECORDED');
    assert(!should_record_swap(1, 1_000, 1_000), 'SAME_TIME_REAL_SWAP_RECORDED');
}

#[test]
fn reward_claim_cursor_waits_for_open_epoch_completion() {
    assert(eligible_claim_epoch_end(0, 0, 0) == 0, 'NO_REWARD_EPOCH');
    assert(eligible_claim_epoch_end(3, 40, 100) == 2, 'OPEN_EPOCH_MUST_WAIT');
    assert(eligible_claim_epoch_end(3, 100, 100) == 3, 'CLOSED_EPOCH_AVAILABLE');
}


#[test]
fn twap_rejects_unregistered_pool_initializer() {
    let custody: ContractAddress = 1.try_into().unwrap();
    let attacker: ContractAddress = 2.try_into().unwrap();
    let zero: ContractAddress = 0.try_into().unwrap();
    assert(is_authorized_pool_initializer(custody, custody), 'CUSTODY_REJECTED');
    assert(!is_authorized_pool_initializer(attacker, custody), 'ATTACKER_ACCEPTED');
    assert(!is_authorized_pool_initializer(attacker, zero), 'ZERO_CUSTODY_ACCEPTED');
}


#[test]
fn opening_ticks_match_ekubo_v5_1_math_without_oracle() {
    // Ekubo v5.1.0 ticks use sqrt(1.000001)^tick, not 1.0001.
    // The opening square-root ratios are the exact Q128 integers produced
    // by the factory's fixed valuation calculation.
    let strk_sqrt = opening_sqrt_ratio(50_000_000_000_000_000_000_000);
    let usdc_sqrt = opening_sqrt_ratio(2_300_000_000);
    assert(
        strk_sqrt == 2_406_159_691_680_045_115_450_337_724_776_250_528,
        'STRK_SQRT_RATIO_MISMATCH',
    );
    assert(
        usdc_sqrt == 516_063_760_833_704_781_729_771_573_554,
        'USDC_SQRT_RATIO_MISMATCH',
    );

    let strk_tick = opening_tick(50_000_000_000_000_000_000_000);
    let usdc_tick = opening_tick(2_300_000_000);
    assert(strk_tick.sign && strk_tick.mag == 9_903_493, 'STRK_TICK_MISMATCH');
    assert(usdc_tick.sign && usdc_tick.mag == 40_613_643, 'USDC_TICK_MISMATCH');

    // Prove each opening ratio lies inside the exact Ekubo tick interval.
    assert(
        tick_to_sqrt_ratio(strk_tick) <= strk_sqrt,
        'STRK_TICK_LOWER_BOUND',
    );
    assert(
        strk_sqrt < tick_to_sqrt_ratio(i129 { mag: 9_903_492, sign: true }),
        'STRK_TICK_UPPER_BOUND',
    );
    assert(
        tick_to_sqrt_ratio(usdc_tick) <= usdc_sqrt,
        'USDC_TICK_LOWER_BOUND',
    );
    assert(
        usdc_sqrt < tick_to_sqrt_ratio(i129 { mag: 40_613_642, sign: true }),
        'USDC_TICK_UPPER_BOUND',
    );
}

#[test]
fn one_sided_ekubo_positions_deposit_at_least_95_percent() {
    let supply: u128 = 1_000_000_000_000_000_000_000_000_000;
    let upper = tick_to_sqrt_ratio(max_tick());

    let strk_lower = tick_to_sqrt_ratio(i129 { mag: 9_903_493, sign: true });
    let strk_liquidity = max_liquidity_for_token0(strk_lower, upper, supply);
    let strk_deposit = amount0_delta(strk_lower, upper, strk_liquidity, true);
    let strk_principal_view = amount0_delta(strk_lower, upper, strk_liquidity, false);
    assert(strk_liquidity == 7_071_066_059_228_444_773_902_915, 'STRK_LIQUIDITY');
    assert(strk_deposit == 999_999_999_999_999_999_999_999_987, 'STRK_DEPOSIT');
    assert(strk_principal_view + 1 == strk_deposit, 'STRK_ROUNDING');
    assert(strk_deposit * 10_000 >= supply * 9_500, 'STRK_BELOW_95_PERCENT');

    let usdc_lower = tick_to_sqrt_ratio(i129 { mag: 40_613_643, sign: true });
    let usdc_liquidity = max_liquidity_for_token0(usdc_lower, upper, supply);
    let usdc_deposit = amount0_delta(usdc_lower, upper, usdc_liquidity, true);
    let usdc_principal_view = amount0_delta(usdc_lower, upper, usdc_liquidity, false);
    assert(usdc_liquidity == 1_516_574_980_955_801_032, 'USDC_LIQUIDITY');
    assert(usdc_deposit == 999_999_999_999_999_999_547_387_921, 'USDC_DEPOSIT');
    assert(usdc_principal_view + 1 == usdc_deposit, 'USDC_ROUNDING');
    assert(usdc_deposit * 10_000 >= supply * 9_500, 'USDC_BELOW_95_PERCENT');
}

#[test]
fn first_strk_and_usdc_buyer_swaps_match_ekubo_v5_1_math() {
    let fee: u128 = 3_402_823_669_209_384_634_633_746_074_317_682_114;
    let limit = max_sqrt_ratio();

    // Exact-input quote-token1 -> launch-token0, using the actual Kubo
    // opening price and liquidity computed with Ekubo v5.1.0 math.
    let strk = swap_result(
        2_406_159_691_680_045_115_450_337_724_776_250_528,
        7_071_066_059_228_444_773_902_915,
        limit,
        i129 { mag: 1_000_000_000_000_000_000, sign: false },
        true,
        fee,
    );
    assert(strk.consumed_amount.mag == 1_000_000_000_000_000_000, 'STRK_INPUT');
    assert(!strk.consumed_amount.sign, 'STRK_INPUT_DIRECTION');
    assert(strk.fee_amount == 10_000_000_000_000_000, 'STRK_SWAP_FEE');
    assert(strk.calculated_amount == 19_799_607_967_665_070_977_159, 'STRK_FIRST_BUY_OUTPUT');
    // At the post-fee spot price the output would be 19,800 tokens.
    // The exact curve impact is below 1 basis point.
    assert(
        (19_800_000_000_000_000_000_000 - strk.calculated_amount) * 10_000
            < 19_800_000_000_000_000_000_000,
        'STRK_PRICE_IMPACT',
    );
    assert(
        strk.sqrt_ratio_next == 2_406_207_333_653_748_934_516_712_208_959_643_118,
        'STRK_FIRST_BUY_PRICE',
    );

    let usdc = swap_result(
        516_063_760_833_704_781_729_771_573_554,
        1_516_574_980_955_801_032,
        limit,
        i129 { mag: 1_000_000, sign: false },
        true,
        fee,
    );
    assert(usdc.consumed_amount.mag == 1_000_000, 'USDC_INPUT');
    assert(!usdc.consumed_amount.sign, 'USDC_INPUT_DIRECTION');
    assert(usdc.fee_amount == 10_000, 'USDC_SWAP_FEE');
    assert(
        usdc.calculated_amount == 430_249_588_207_557_551_966_655,
        'USDC_FIRST_BUY_OUTPUT',
    );
    // Post-fee spot output is about 430,434.78 tokens; curve impact is below 5 bps.
    assert(
        (430_434_782_608_695_652_174_331 - usdc.calculated_amount) * 10_000
            < 430_434_782_608_695_652_174_331 * 5,
        'USDC_PRICE_IMPACT',
    );
    assert(
        usdc.sqrt_ratio_next == 516_285_892_642_208_846_109_773_760_950,
        'USDC_FIRST_BUY_PRICE',
    );
}


#[test]
fn contract_address_derivation_matches_starknet_js_reference_vector() {
    // Cross-checked against the installed Starknet.js hash implementation:
    // calculateContractAddressFromHash(1234, class_hash, [1234, true, false], deployer).
    let deployer: ContractAddress =
        0x052fb1a9ab0db3c4f81d70fea6a2f6e55f57c709a46089b25eeec0e959db3695
            .try_into()
            .unwrap();
    let class_hash: ClassHash =
        0x1cf4fe5d37868d25524cdacb89518d88bf217a9240a1e6fde71cc22c429e0e3
            .try_into()
            .unwrap();
    let calldata: Array<felt252> = array![1234, 1, 0];
    let actual = predict_deployed_address(deployer, 1234, class_hash, calldata.span());
    let expected: ContractAddress =
        0x51e39cc7419e60285d34f29f0e045b8eea1da0ccd7d1c16f255867120508f56
            .try_into()
            .unwrap();
    assert(actual == expected, actual.into());
}

#[test]
fn pedersen_hash_on_elements_matches_starknet_js_reference_vector() {
    let values: Array<felt252> = array![0xabc, 0x123, 0xabc123];
    let length: felt252 = values.len().into();
    let mut remaining = values.span();
    let mut state = PedersenTrait::new(0);
    while let Option::Some(value) = remaining.pop_front() {
        state = state.update(*value);
    };
    state = state.update(length);
    assert(
        state.finalize() == 0x148141e8f7db29d005a0187669a56f0790d7e8c2c5b2d780e4d8b9e436a5521,
        'PEDERSEN_HASH_VECTOR_MISMATCH',
    );
}


#[test]
fn kubofun_sell_math_after_first_buy_returns_strk() {
    let fee: u128 = 3_402_823_669_209_384_634_633_746_074_317_682_114;
    let opening_sqrt: u256 =
        2_406_159_691_680_045_115_450_337_724_776_250_528;
    let liquidity: u128 = 7_071_066_059_228_444_773_902_915;

    // First Buy: 1 STRK in, KUBOFUN out.
    let buy = swap_result(
        opening_sqrt,
        liquidity,
        max_sqrt_ratio(),
        i129 { mag: 1_000_000_000_000_000_000, sign: false },
        true,
        fee,
    );

    assert(buy.calculated_amount > 0, 'BUY_RETURNED_NO_TOKEN');

    // Then Sell: 1 KUBOFUN in, STRK out.
    let sell = swap_result(
        buy.sqrt_ratio_next,
        liquidity,
        min_sqrt_ratio(),
        i129 { mag: 1_000_000_000_000_000_000, sign: false },
        false,
        fee,
    );

    assert(sell.consumed_amount.mag > 0, 'SELL_CONSUMED_NO_TOKEN');
    assert(sell.calculated_amount > 0, 'SELL_RETURNED_NO_STRK');
    assert(sell.sqrt_ratio_next < buy.sqrt_ratio_next, 'SELL_PRICE_DID_NOT_FALL');
}


#[test]
fn twap_noop_swap_never_creates_price_moving_observation() {
    let current = 1_000_u256;
    assert(!is_price_moving_swap(0, current, current), 'ZERO_AMOUNT_NOT_NOOP');
    assert(!is_price_moving_swap(10, current, current), 'CURRENT_PRICE_LIMIT_NOT_NOOP');
    assert(is_price_moving_swap(10, 1_001_u256, current), 'PRICE_MOVING_SWAP_IGNORED');
}


#[test]
fn smart_account_pool_permission_binds_the_complete_ekubo_pool_key() {
    let token0: ContractAddress = 10.try_into().unwrap();
    let token1: ContractAddress = 20.try_into().unwrap();
    let extension_a: ContractAddress = 30.try_into().unwrap();
    let extension_b: ContractAddress = 31.try_into().unwrap();
    let approved = PoolKey {
        token0,
        token1,
        fee: 100,
        tick_spacing: 1,
        extension: extension_a,
    };
    let same_pool = PoolKey {
        token0,
        token1,
        fee: 100,
        tick_spacing: 1,
        extension: extension_a,
    };
    let different_extension = PoolKey {
        token0,
        token1,
        fee: 100,
        tick_spacing: 1,
        extension: extension_b,
    };
    let different_fee = PoolKey {
        token0,
        token1,
        fee: 101,
        tick_spacing: 1,
        extension: extension_a,
    };
    let different_spacing = PoolKey {
        token0,
        token1,
        fee: 100,
        tick_spacing: 2,
        extension: extension_a,
    };

    assert(approved == same_pool, 'SAME_POOL_KEY_MISMATCH');
    assert(approved != different_extension, 'EXTENSION_NOT_BOUND');
    assert(approved != different_fee, 'FEE_NOT_BOUND');
    assert(approved != different_spacing, 'TICK_SPACING_NOT_BOUND');
}

#[test]
fn session_policy_accepts_only_one_self_trade_call() {
    let account: ContractAddress = 100.try_into().unwrap();
    let other: ContractAddress = 200.try_into().unwrap();
    let trade_selector = 0x1234;

    assert(
        crate::session_policy::is_only_self_trade_call(
            1, account, account, trade_selector, trade_selector,
        ),
        'VALID_SELF_TRADE_REJECTED',
    );
    assert(
        !crate::session_policy::is_only_self_trade_call(
            2, account, account, trade_selector, trade_selector,
        ),
        'BATCHED_CALLS_ACCEPTED',
    );
    assert(
        !crate::session_policy::is_only_self_trade_call(
            1, other, account, trade_selector, trade_selector,
        ),
        'EXTERNAL_TARGET_ACCEPTED',
    );
    assert(
        !crate::session_policy::is_only_self_trade_call(
            1, account, account, 0x9999, trade_selector,
        ),
        'NON_TRADE_SELECTOR_ACCEPTED',
    );
}

#[test]
fn session_policy_enforces_tokens_trade_cap_deadline_and_expiry() {
    let token_a: ContractAddress = 10.try_into().unwrap();
    let token_b: ContractAddress = 20.try_into().unwrap();

    assert(
        crate::session_policy::trade_is_within_policy(
            true, true, token_a, token_b, 100, 1, 500, 400, 600, 100,
        ),
        'VALID_TRADE_REJECTED',
    );
    assert(
        !crate::session_policy::trade_is_within_policy(
            false, true, token_a, token_b, 100, 1, 500, 400, 600, 100,
        ),
        'UNAPPROVED_INPUT_ACCEPTED',
    );
    assert(
        !crate::session_policy::trade_is_within_policy(
            true, false, token_a, token_b, 100, 1, 500, 400, 600, 100,
        ),
        'UNAPPROVED_OUTPUT_ACCEPTED',
    );
    assert(
        !crate::session_policy::trade_is_within_policy(
            true, true, token_a, token_b, 101, 1, 500, 400, 600, 100,
        ),
        'OVER_CAP_TRADE_ACCEPTED',
    );
    assert(
        !crate::session_policy::trade_is_within_policy(
            true, true, token_a, token_b, 100, 1, 399, 400, 600, 100,
        ),
        'EXPIRED_DEADLINE_ACCEPTED',
    );
    assert(
        !crate::session_policy::trade_is_within_policy(
            true, true, token_a, token_b, 100, 1, 500, 600, 600, 100,
        ),
        'EXPIRED_SESSION_ACCEPTED',
    );
}

#[test]
fn session_policy_enforces_daily_spend_without_overflow() {
    assert(
        crate::session_policy::daily_spend_is_within_limit(40, 60, 100),
        'EXACT_DAILY_CAP_REJECTED',
    );
    assert(
        !crate::session_policy::daily_spend_is_within_limit(41, 60, 100),
        'DAILY_CAP_EXCEEDED',
    );
    assert(
        !crate::session_policy::daily_spend_is_within_limit(
            0, 101, 100,
        ),
        'REQUEST_OVER_DAILY_CAP',
    );
    assert(
        !crate::session_policy::daily_spend_is_within_limit(
            340282366920938463463374607431768211455, 1, 340282366920938463463374607431768211455,
        ),
        'DAILY_SPEND_OVERFLOW_ACCEPTED',
    );
}


#[test]
fn session_account_accepts_only_one_self_trade_call() {
    let account: ContractAddress = 1.try_into().unwrap();
    let other: ContractAddress = 2.try_into().unwrap();
    assert(is_only_self_trade_call(1, account, account, 77, 77), 'VALID_TRADE_CALL_REJECTED');
    assert(!is_only_self_trade_call(2, account, account, 77, 77), 'MULTIPLE_CALLS_ACCEPTED');
    assert(!is_only_self_trade_call(1, other, account, 77, 77), 'FOREIGN_TARGET_ACCEPTED');
    assert(!is_only_self_trade_call(1, account, account, 78, 77), 'FOREIGN_SELECTOR_ACCEPTED');
}

#[test]
fn session_account_enforces_token_trade_and_expiry_policy() {
    let input: ContractAddress = 1.try_into().unwrap();
    let output: ContractAddress = 2.try_into().unwrap();

    assert(
        trade_is_within_policy(true, true, input, output, 50, 40, 150, 100, 200, 100),
        'VALID_SESSION_TRADE_REJECTED',
    );
    assert(
        !trade_is_within_policy(false, true, input, output, 50, 40, 150, 100, 200, 100),
        'UNALLOWED_INPUT_ACCEPTED',
    );
    assert(
        !trade_is_within_policy(true, false, input, output, 50, 40, 150, 100, 200, 100),
        'UNALLOWED_OUTPUT_ACCEPTED',
    );
    assert(
        !trade_is_within_policy(true, true, input, output, 101, 40, 150, 100, 200, 100),
        'OVER_LIMIT_TRADE_ACCEPTED',
    );
    assert(
        !trade_is_within_policy(true, true, input, output, 50, 40, 99, 100, 200, 100),
        'EXPIRED_DEADLINE_ACCEPTED',
    );
    assert(
        !trade_is_within_policy(true, true, input, output, 50, 40, 150, 100, 100, 100),
        'EXPIRED_SESSION_ACCEPTED',
    );
}

#[test]
fn session_account_enforces_per_token_daily_spend_limit() {
    assert(daily_spend_is_within_limit(40, 50, 100), 'VALID_DAILY_SPEND_REJECTED');
    assert(!daily_spend_is_within_limit(60, 50, 100), 'DAILY_CAP_BYPASSED');
    assert(!daily_spend_is_within_limit(0, 101, 100), 'REQUEST_OVER_CAP');
}

fn deploy_test_manager() -> (
    IPortfolioSmartAccountManagerDispatcher,
    ContractAddress,
) {
    let contract = declare("PortfolioSmartAccountManager")
        .unwrap()
        .contract_class();

    let child_class_hash: ClassHash = 1.try_into().unwrap();
    let legacy_manager: ContractAddress = 2.try_into().unwrap();
    let calldata = array![child_class_hash.into(), legacy_manager.into()];
    let (address, _) = contract.deploy(@calldata).unwrap();

    (
        IPortfolioSmartAccountManagerDispatcher {
            contract_address: address,
        },
        address,
    )
}

#[test]
#[should_panic]
fn manager_rejects_wallet_creation_before_initialization() {
    let (manager, _) = deploy_test_manager();
    manager.create_wallet(123, 1);
}

#[test]
#[should_panic]
fn manager_rejects_unauthorized_initialization() {
    let (manager, address) = deploy_test_manager();
    let attacker: ContractAddress = 3.try_into().unwrap();

    start_cheat_caller_address(address, attacker);
    manager.initialize();
}

#[test]
fn manager_allows_admin_initialization() {
    let (manager, address) = deploy_test_manager();
    let admin: ContractAddress =
        0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066
            .try_into()
            .unwrap();

    start_cheat_caller_address(address, admin);
    manager.initialize();
    stop_cheat_caller_address(address);
}

#[test]
#[should_panic]
fn manager_rejects_second_initialization() {
    let (manager, address) = deploy_test_manager();
    let admin: ContractAddress =
        0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066
            .try_into()
            .unwrap();

    start_cheat_caller_address(address, admin);
    manager.initialize();
    manager.initialize();
}
