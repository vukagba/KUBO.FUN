use starknet::ContractAddress;
use ekubo::interfaces::router::Swap;

const KUBOFUN_ADMIN: felt252 =
    0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066;

const KUBO_TOKEN: felt252 =
    0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4;

const KUBO_THRESHOLD: u256 =
    1000000000000000000000000;

const FREE_WALLETS: u32 = 3;

#[starknet::interface]
pub trait IPortfolioManager<TContractState> {
    fn create_wallet(ref self: TContractState) -> ContractAddress;
    fn deposit(
        ref self: TContractState,
        wallet_id: u32,
        token: ContractAddress,
        amount: u128,
    );
    fn execute_trade(
        ref self: TContractState,
        wallet_id: u32,
        input_token: ContractAddress,
        output_token: ContractAddress,
        gross_input: u128,
        min_output: u128,
        deadline: u64,
        routes: Array<Swap>,
    ) -> u128;
    fn recover(
        ref self: TContractState,
        wallet_id: u32,
        token: ContractAddress,
        amount: u128,
    );
    fn get_wallet(
        self: @TContractState,
        owner: ContractAddress,
        wallet_id: u32,
    ) -> ContractAddress;
    fn get_wallet_count(
        self: @TContractState,
        owner: ContractAddress,
    ) -> u32;
    fn is_eligible(self: @TContractState, owner: ContractAddress) -> bool;
}

#[starknet::contract]
pub mod PortfolioManager {
    use core::num::traits::Zero;
    use core::traits::TryInto;
    use starknet::{
        ContractAddress, get_caller_address, get_contract_address,
        SyscallResultTrait,
    };
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess,
        StoragePointerReadAccess, StoragePointerWriteAccess,
    };
    use starknet::syscalls::deploy_syscall;
    use ekubo::interfaces::erc20::{
        IERC20Dispatcher, IERC20DispatcherTrait,
    };
    use ekubo::interfaces::router::Swap;
    use crate::user_trading_wallet::{
        IUserTradingWalletDispatcher, IUserTradingWalletDispatcherTrait,
    };
    use super::{
        KUBOFUN_ADMIN, KUBO_TOKEN, KUBO_THRESHOLD, FREE_WALLETS,
    };

    #[storage]
    pub struct Storage {
        child_wallet_class_hash: starknet::ClassHash,
        wallets: Map<(ContractAddress, u32), ContractAddress>,
        wallet_count: Map<ContractAddress, u32>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        WalletCreated: WalletCreated,
        Deposited: Deposited,
        Recovery: Recovery,
    }

    #[derive(Drop, starknet::Event)]
    pub struct WalletCreated {
        owner: ContractAddress,
        wallet_id: u32,
        wallet: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Deposited {
        owner: ContractAddress,
        wallet_id: u32,
        token: ContractAddress,
        amount: u128,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Recovery {
        owner: ContractAddress,
        wallet_id: u32,
        token: ContractAddress,
        amount: u128,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        child_wallet_class_hash: starknet::ClassHash,
    ) {
        assert(!child_wallet_class_hash.is_zero(), 'CHILD_CLASS_HASH_ZERO');
        self.child_wallet_class_hash.write(child_wallet_class_hash);
    }

    fn admin_address() -> ContractAddress {
        KUBOFUN_ADMIN.try_into().expect('ADMIN_ADDRESS')
    }

    fn kubo_address() -> ContractAddress {
        KUBO_TOKEN.try_into().expect('KUBO_ADDRESS')
    }

    fn eligible(owner: ContractAddress) -> bool {
        if owner == admin_address() {
            return true;
        };

        let kubo = IERC20Dispatcher {
            contract_address: kubo_address(),
        };
        kubo.balanceOf(owner) >= KUBO_THRESHOLD
    }

    fn require_trading_eligibility(
        owner: ContractAddress,
        wallet_id: u32,
    ) {
        if wallet_id > FREE_WALLETS && owner != admin_address() {
            assert(eligible(owner), 'KUBO_THRESHOLD_REQUIRED');
        };
    }

    fn owned_wallet(
        self: @ContractState,
        owner: ContractAddress,
        wallet_id: u32,
    ) -> ContractAddress {
        assert(wallet_id > 0, 'WALLET_ID_ZERO');
        let wallet = self.wallets.read((owner, wallet_id));
        assert(!wallet.is_zero(), 'WALLET_NOT_FOUND');
        wallet
    }

    #[abi(embed_v0)]
    impl PortfolioManagerImpl of super::IPortfolioManager<ContractState> {
        fn create_wallet(ref self: ContractState) -> ContractAddress {
            let owner = get_caller_address();
            assert(!owner.is_zero(), 'OWNER_ZERO');

            let current = self.wallet_count.read(owner);
            let next_id = current + 1;

            // Ordinary users may create at most 100 child wallets.
            if owner != admin_address() {
                assert(next_id <= 100, 'WALLET_LIMIT_REACHED');
            };

            if next_id > FREE_WALLETS && owner != admin_address() {
                assert(eligible(owner), 'KUBO_THRESHOLD_REQUIRED');
            };

            let manager = get_contract_address();
            let calldata = array![owner.into(), manager.into()];
            // Each wallet gets a unique deployment salt.
            let salt: felt252 = next_id.into();

            let (wallet, _) = deploy_syscall(
                self.child_wallet_class_hash.read(),
                salt,
                calldata.span(),
                false,
            ).unwrap_syscall();

            self.wallets.write((owner, next_id), wallet);
            self.wallet_count.write(owner, next_id);

            self.emit(WalletCreated {
                owner,
                wallet_id: next_id,
                wallet,
            });

            wallet
        }

        fn deposit(
            ref self: ContractState,
            wallet_id: u32,
            token: ContractAddress,
            amount: u128,
        ) {
            let owner = get_caller_address();
            assert(!token.is_zero(), 'TOKEN_ZERO');
            assert(amount > 0, 'AMOUNT_ZERO');

            // Deposits remain available even when trading eligibility is lost.
            let wallet = owned_wallet(@self, owner, wallet_id);

            let dispatcher = IERC20Dispatcher { contract_address: token };
            let before_balance = dispatcher.balanceOf(wallet);

            assert(
                dispatcher.transferFrom(owner, wallet, amount.into()),
                'DEPOSIT_TRANSFER_FAILED',
            );

            let after_balance = dispatcher.balanceOf(wallet);
            assert(after_balance >= before_balance, 'DEPOSIT_BALANCE');
            assert(
                after_balance - before_balance == amount.into(),
                'DEPOSIT_AMOUNT_MISMATCH',
            );

            self.emit(Deposited { owner, wallet_id, token, amount });
        }

        fn execute_trade(
            ref self: ContractState,
            wallet_id: u32,
            input_token: ContractAddress,
            output_token: ContractAddress,
            gross_input: u128,
            min_output: u128,
            deadline: u64,
            routes: Array<Swap>,
        ) -> u128 {
            let owner = get_caller_address();
            assert(!owner.is_zero(), 'OWNER_ZERO');
            assert(!input_token.is_zero(), 'INPUT_TOKEN_ZERO');
            assert(!output_token.is_zero(), 'OUTPUT_TOKEN_ZERO');
            assert(input_token != output_token, 'SAME_TOKEN');
            assert(gross_input > 0, 'AMOUNT_ZERO');
            assert(min_output > 0, 'MIN_OUTPUT_ZERO');

            // Wallets 4-100 must meet the live KUBO balance threshold.
            require_trading_eligibility(owner, wallet_id);

            let wallet = owned_wallet(@self, owner, wallet_id);
            let child = IUserTradingWalletDispatcher {
                contract_address: wallet,
            };

            // The child executes the Ekubo routes and charges the 0.5% fee once.
            child.execute_trade(
                input_token,
                output_token,
                gross_input,
                min_output,
                deadline,
                routes,
            )
        }

        fn recover(
            ref self: ContractState,
            wallet_id: u32,
            token: ContractAddress,
            amount: u128,
        ) {
            let owner = get_caller_address();
            assert(!token.is_zero(), 'TOKEN_ZERO');
            assert(amount > 0, 'AMOUNT_ZERO');

            // Recovery deliberately does not require KUBO eligibility.
            let wallet = owned_wallet(@self, owner, wallet_id);
            let child = IUserTradingWalletDispatcher {
                contract_address: wallet,
            };

            child.withdraw(token, amount);

            self.emit(Recovery { owner, wallet_id, token, amount });
        }

        fn get_wallet(
            self: @ContractState,
            owner: ContractAddress,
            wallet_id: u32,
        ) -> ContractAddress {
            owned_wallet(self, owner, wallet_id)
        }

        fn get_wallet_count(
            self: @ContractState,
            owner: ContractAddress,
        ) -> u32 {
            self.wallet_count.read(owner)
        }

        fn is_eligible(
            self: @ContractState,
            owner: ContractAddress,
        ) -> bool {
            eligible(owner)
        }
    }
}
