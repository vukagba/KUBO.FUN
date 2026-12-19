use ekubo::types::i129::i129;

/// Interpolate cumulative tick at target_time between two observations.
/// The tick is constant between observations because a new observation is
/// written immediately before the first swap at each new block timestamp.
pub fn interpolate_tick_cumulative(
    base_cumulative: i129,
    next_cumulative: i129,
    base_time: u64,
    next_time: u64,
    target_time: u64,
) -> i129 {
    let elapsed = i129 { mag: (next_time - base_time).into(), sign: false };
    let tick = (next_cumulative - base_cumulative) / elapsed;
    base_cumulative
        + tick * i129 { mag: (target_time - base_time).into(), sign: false }
}

/// Return the arithmetic average tick over an elapsed-time interval.
/// Averaging ticks corresponds to a geometric time-weighted average price.
pub fn average_tick(
    start_cumulative: i129,
    end_cumulative: i129,
    start_time: u64,
    end_time: u64,
) -> i129 {
    (end_cumulative - start_cumulative)
        / i129 { mag: (end_time - start_time).into(), sign: false }
}


/// Advance a half-open lower-bound search by one candidate observation.
/// Keeping this step pure lets the two-element termination boundary be tested.
pub fn lower_bound_step(
    low: u64,
    high: u64,
    candidate_timestamp: u64,
    target_time: u64,
) -> (u64, u64) {
    let middle = low + (high - low) / 2;
    if candidate_timestamp <= target_time {
        (middle + 1, high)
    } else {
        (low, middle)
    }
}

#[cfg(test)]
#[test]
fn lower_bound_search_terminates_with_two_observations() {
    let timestamps = array![100_u64, 200_u64];
    let mut low = 0_u64;
    let mut high = 2_u64;
    while low < high {
        let middle = low + (high - low) / 2;
        let candidate = *timestamps.at(middle);
        let (next_low, next_high) = lower_bound_step(low, high, candidate, 100);
        low = next_low;
        high = next_high;
    };
    assert(low == 1, 'LOWER_BOUND_TWO_ITEM_RESULT');
}

/// True only for the first swap observed at a later block timestamp.
pub fn should_record_observation(last_timestamp: u64, now: u64) -> bool {
    now > last_timestamp
}
