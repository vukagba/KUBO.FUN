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

/// True only for the first swap observed at a later block timestamp.
pub fn should_record_observation(last_timestamp: u64, now: u64) -> bool {
    now > last_timestamp
}

/// Zero-amount price reads must not consume TWAP observation capacity.
pub fn should_record_swap(amount: u128, last_timestamp: u64, now: u64) -> bool {
    amount > 0 && now > last_timestamp
}


/// Absolute index of the oldest observation still retained by the ring buffer.
pub fn oldest_observation_index(count: u64, capacity: u64) -> u64 {
    if count > capacity { count - capacity } else { 0_u64 }
}

/// Physical storage slot for an absolute observation index.
pub fn observation_slot(index: u64, capacity: u64) -> u64 {
    index % capacity
}

/// True only when a swap can move the pool price.
pub fn is_price_moving_swap(amount: u128, sqrt_ratio_limit: u256, current_sqrt_ratio: u256) -> bool {
    amount > 0 && sqrt_ratio_limit != current_sqrt_ratio
}
