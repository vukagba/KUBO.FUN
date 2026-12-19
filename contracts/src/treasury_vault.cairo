use starknet::storage::{
    Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
    StoragePointerWriteAccess,
};
use starknet::{ContractAddress, get_block_timestamp, get_caller_address};
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
use pragma_lib::abi::{IPragmaABIDispatcher, IPragmaABIDispatcherTrait};
use pragma_lib::types::DataType;

const STRK_USD_FEED: felt252 = 6004514686061859652;
const USDC_USD_FEED: felt252 = 6148332971638477636;
const MAX_LAUNCH_BUDGET_USD_E8: u256 = 400000000000;
const MAX_ORACLE_AGE_SECONDS: u64 = 120;
const MIN_ORACLE_SOURCES: u32 = 2;
const MAX_ORACLE_PRICE_USD_E8: u256 = 1000000000000000000000;

#[starknet::interface]
pub trait IQuoteTokenMetadata<TContractState> {
    fn decimals(self: @TContractState) -> u8;
}

#[starknet::interface]
pub trait IKuboTreasuryVault<TContractState> {
    fn reserve_launch_quote(
        ref self: TContractState,
        launch_id: felt252,
        quote_token: ContractAddress,
        amount: u128,
    );
    fn set_factory(ref self: TContractState, factory: ContractAddress);
    fn set_daily_budget_cap(ref self: TContractState, daily_cap_usd_e8: u256);
    fn get_daily_budget_cap(self: @TContractState) -> u256;
    fn get_factory(self: @TContractState) -> ContractAddress;
    fn get_launch_reservation(self: @TContractState, launch_id: felt252) -> (ContractAddress, u128, bool);
    fn withdraw_treasury(ref self: TContractState, token: ContractAddress, amount: u128);
}

fn pow10(exponent: u32) -> u256 {
    let mut value = 1_u256;
    let mut i = 0_u32;
    loop {
        if i >= exponent {
            break;
        }
        value *= 10_u256;
        i += 1;
    };
    value
}

#[starknet::contract]
pub mod KuboTreasuryVault {
    use super::{
        ContractAddress, DataType, IPragmaABIDispatcher, IPragmaABIDispatcherTrait,
        IERC20Dispatcher, IERC20DispatcherTrait, IQuoteTokenMetadataDispatcher,
        IQuoteTokenMetadataDispatcherTrait, IKuboTreasuryVault, Map,
        MAX_LAUNCH_BUDGET_USD_E8, MAX_ORACLE_AGE_SECONDS, MAX_ORACLE_PRICE_USD_E8,
        MIN_ORACLE_SOURCES,
        STRK_USD_FEED, USDC_USD_FEED, get_block_timestamp,
        get_caller_address, pow10,
    };
    use starknet::storage::{
        StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };

    #[storage]
    pub struct Storage {
        owner: ContractAddress,
        treasury: ContractAddress,
        factory: ContractAddress,
        pragma_oracle: ContractAddress,
        strk_token: ContractAddress,
        usdc_token: ContractAddress,
        daily_budget_cap_usd_e8: u256,
        daily_spent_usd_e8: Map<u64, u256>,
        reserved: Map<felt252, bool>,
        launch_quote_token: Map<felt252, ContractAddress>,
        launch_quote_amount: Map<felt252, u128>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        QuoteBudgetReserved: QuoteBudgetReserved,
        FactoryUpdated: FactoryUpdated,
        DailyBudgetCapUpdated: DailyBudgetCapUpdated,
        TreasuryWithdrawal: TreasuryWithdrawal,
    }

    #[derive(Drop, starknet::Event)]
    pub struct QuoteBudgetReserved {
        #[key]
        launch_id: felt252,
        quote_token: ContractAddress,
        quote_amount: u128,
        oracle_price_usd_e8: u256,
        oracle_timestamp: u64,
        quote_value_usd_e8: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct FactoryUpdated {
        previous_factory: ContractAddress,
        new_factory: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct DailyBudgetCapUpdated {
        previous_cap_usd_e8: u256,
        new_cap_usd_e8: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TreasuryWithdrawal {
        token: ContractAddress,
        amount: u128,
        recipient: ContractAddress,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        treasury: ContractAddress,
        factory: ContractAddress,
        pragma_oracle: ContractAddress,
        strk_token: ContractAddress,
        usdc_token: ContractAddress,
    ) {
        assert(!owner.is_zero(), 'OWNER_ZERO');
        assert(!treasury.is_zero(), 'TREASURY_ZERO');
        assert(!factory.is_zero(), 'FACTORY_ZERO');
        assert(!pragma_oracle.is_zero(), 'ORACLE_ZERO');
        assert(!strk_token.is_zero(), 'STRK_ZERO');
        assert(!usdc_token.is_zero(), 'USDC_ZERO');
        assert(strk_token != usdc_token, 'QUOTE_TOKENS_SAME');

        self.owner.write(owner);
        self.treasury.write(treasury);
        self.factory.write(factory);
        self.pragma_oracle.write(pragma_oracle);
        self.strk_token.write(strk_token);
        self.usdc_token.write(usdc_token);
        // A zero daily cap pauses launches until the treasury owner explicitly
        // configures an aggregate spending limit.
        self.daily_budget_cap_usd_e8.write(0);
    }

    #[abi(embed_v0)]
    impl KuboTreasuryVaultImpl of IKuboTreasuryVault<ContractState> {
        fn reserve_launch_quote(
            ref self: ContractState,
            launch_id: felt252,
            quote_token: ContractAddress,
            amount: u128,
        ) {
            assert(get_caller_address() == self.factory.read(), 'ONLY_FACTORY');
            assert(launch_id != 0, 'LAUNCH_ID_ZERO');
            assert(!self.reserved.read(launch_id), 'ALREADY_RESERVED');
            assert(amount > 0, 'ZERO_QUOTE_AMOUNT');

            let (feed_id, quote_decimals, expected_decimals) = if quote_token == self.strk_token.read() {
                (STRK_USD_FEED, 18_u32, 18_u8)
            } else if quote_token == self.usdc_token.read() {
                (USDC_USD_FEED, 6_u32, 6_u8)
            } else {
                panic_with_felt252('QUOTE_NOT_ALLOWED')
            };
            assert(
                IQuoteTokenMetadataDispatcher { contract_address: quote_token }.decimals()
                    == expected_decimals,
                'QUOTE_DECIMALS_MISMATCH',
            );

            let oracle = IPragmaABIDispatcher {
                contract_address: self.pragma_oracle.read(),
            };
            let price = oracle.get_data_median(DataType::SpotEntry(feed_id));
            assert(price.price > 0, 'ORACLE_PRICE_ZERO');
            assert(price.decimals <= 18, 'ORACLE_DECIMALS');
            assert(price.num_sources_aggregated >= MIN_ORACLE_SOURCES, 'ORACLE_SOURCES');

            let now = get_block_timestamp();
            assert(price.last_updated_timestamp <= now, 'ORACLE_FUTURE');
            assert(
                now - price.last_updated_timestamp <= MAX_ORACLE_AGE_SECONDS,
                'ORACLE_STALE',
            );

            let price_usd_e8 = if price.decimals < 8 {
                price.price.into() * pow10(8 - price.decimals)
            } else if price.decimals > 8 {
                let divisor = pow10(price.decimals - 8);
                (price.price.into() + divisor - 1_u256) / divisor
            } else {
                price.price.into()
            };
            assert(price_usd_e8 > 0, 'ORACLE_NORMALIZED_ZERO');
            assert(price_usd_e8 <= MAX_ORACLE_PRICE_USD_E8, 'ORACLE_PRICE_TOO_HIGH');

            // Compare cross-products rather than a rounded USD quotient. The
            // oracle price is rounded upward when normalized, so this check
            // cannot understate the treasury's USD exposure.
            assert(
                amount.into() * price_usd_e8
                    <= MAX_LAUNCH_BUDGET_USD_E8 * pow10(quote_decimals),
                'TREASURY_CAP',
            );
            let quote_value_numerator = amount.into() * price_usd_e8;
            let quote_value_denominator = pow10(quote_decimals);
            let quote_value_usd_e8 =
                (quote_value_numerator + quote_value_denominator - 1_u256)
                    / quote_value_denominator;

            let daily_cap = self.daily_budget_cap_usd_e8.read();
            assert(daily_cap > 0, 'TREASURY_LAUNCHES_PAUSED');
            let day = now / 86400;
            let daily_spent = self.daily_spent_usd_e8.read(day);
            assert(
                daily_spent + quote_value_usd_e8 <= daily_cap,
                'TREASURY_DAILY_CAP',
            );

            let token = IERC20Dispatcher { contract_address: quote_token };
            assert(
                token.transfer(self.factory.read(), amount.into()),
                'TREASURY_TRANSFER_FAILED',
            );

            self.daily_spent_usd_e8.write(day, daily_spent + quote_value_usd_e8);
            self.reserved.write(launch_id, true);
            self.launch_quote_token.write(launch_id, quote_token);
            self.launch_quote_amount.write(launch_id, amount);

            self.emit(
                QuoteBudgetReserved {
                    launch_id,
                    quote_token,
                    quote_amount: amount,
                    oracle_price_usd_e8: price_usd_e8,
                    oracle_timestamp: price.last_updated_timestamp,
                    quote_value_usd_e8,
                },
            );
        }

        fn set_factory(ref self: ContractState, factory: ContractAddress) {
            assert(get_caller_address() == self.owner.read(), 'ONLY_OWNER');
            assert(!factory.is_zero(), 'FACTORY_ZERO');
            let previous_factory = self.factory.read();
            self.factory.write(factory);
            self.emit(FactoryUpdated { previous_factory, new_factory: factory });
        }

        fn set_daily_budget_cap(
            ref self: ContractState, daily_cap_usd_e8: u256,
        ) {
            assert(get_caller_address() == self.owner.read(), 'ONLY_OWNER');
            let previous_cap = self.daily_budget_cap_usd_e8.read();
            self.daily_budget_cap_usd_e8.write(daily_cap_usd_e8);
            self.emit(
                DailyBudgetCapUpdated {
                    previous_cap_usd_e8: previous_cap,
                    new_cap_usd_e8: daily_cap_usd_e8,
                },
            );
        }

        fn get_daily_budget_cap(self: @ContractState) -> u256 {
            self.daily_budget_cap_usd_e8.read()
        }

        fn get_factory(self: @ContractState) -> ContractAddress {
            self.factory.read()
        }

        fn get_launch_reservation(
            self: @ContractState, launch_id: felt252,
        ) -> (ContractAddress, u128, bool) {
            (
                self.launch_quote_token.read(launch_id),
                self.launch_quote_amount.read(launch_id),
                self.reserved.read(launch_id),
            )
        }

        fn withdraw_treasury(
            ref self: ContractState, token: ContractAddress, amount: u128,
        ) {
            assert(get_caller_address() == self.owner.read(), 'ONLY_OWNER');
            assert(!token.is_zero(), 'TOKEN_ZERO');
            assert(amount > 0, 'ZERO_AMOUNT');
            assert(
                IERC20Dispatcher { contract_address: token }
                    .transfer(self.treasury.read(), amount.into()),
                'TREASURY_WITHDRAWAL_FAILED',
            );
            self.emit(
                TreasuryWithdrawal {
                    token,
                    amount,
                    recipient: self.treasury.read(),
                },
            );
        }
    }
}
