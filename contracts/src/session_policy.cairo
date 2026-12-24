use starknet::ContractAddress;

/// Pure checks shared by account validation and execution.
pub fn is_only_self_trade_call(
    call_count: u32,
    target: ContractAddress,
    account: ContractAddress,
    selector: felt252,
    trade_selector: felt252,
) -> bool {
    call_count == 1 && target == account && selector == trade_selector
}

pub fn trade_is_within_policy(
    input_token_allowed: bool,
    output_token_allowed: bool,
    input_token: ContractAddress,
    output_token: ContractAddress,
    gross_input: u128,
    minimum_output: u128,
    deadline: u64,
    now: u64,
    session_expiry: u64,
    max_per_trade: u128,
) -> bool {
    input_token_allowed
        && output_token_allowed
        && input_token != output_token
        && gross_input > 0
        && gross_input <= max_per_trade
        && minimum_output > 0
        && deadline >= now
        && session_expiry > now
}

pub fn daily_spend_is_within_limit(
    spent_today: u128,
    requested: u128,
    daily_limit: u128,
) -> bool {
    if requested > daily_limit {
        false
    } else {
        spent_today <= daily_limit - requested
    }
}
