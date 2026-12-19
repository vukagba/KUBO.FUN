use ekubo::types::i129::i129;
use crate::twap_math::{average_tick, interpolate_tick_cumulative, lower_bound_step, should_record_observation, should_record_swap};
use crate::rewards_distributor::eligible_claim_epoch_end;
use crate::twap_extension::is_authorized_pool_initializer;
use crate::factory::opening_tick;
use starknet::ContractAddress;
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
fn opening_ticks_use_fixed_50000_strk_valuation_without_oracle() {
    // 50,000 STRK at 18 decimals, and its $2,300 USDC snapshot at 6 decimals.
    let strk_tick = opening_tick(50_000_000_000_000_000_000_000);
    let usdc_tick = opening_tick(2_300_000_000);

    // Both prices are below one quote unit per token. The USDC raw-unit
    // price is lower because USDC has 6 decimals while the token has 18.
    assert(strk_tick.sign, 'STRK_TICK_SHOULD_BE_NEGATIVE');
    assert(usdc_tick.sign, 'USDC_TICK_SHOULD_BE_NEGATIVE');
    assert(usdc_tick.mag > strk_tick.mag, 'USDC_DECIMAL_SCALING_WRONG');
}
