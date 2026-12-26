use core::hash::HashStateTrait;
use core::pedersen::PedersenTrait;
use starknet::ContractAddress;

const KUBOFUN_ADMIN: felt252 =
    0x044d86a399a8c11f905c362a863bbe981bf7315c07d40e8f5784950b5f1f4066;
const KUBO_TOKEN: felt252 =
    0x02323bf6affe6b9b694a8a8be7fd8994683101347f18c6c619e43197d7a49ca4;
const KUBO_THRESHOLD: u256 = 1_000_000_000_000_000_000_000_000;
const FREE_WALLETS: u32 = 3;
const MAX_WALLETS: u32 = 100;

// Hash owner + global wallet ID so different users never collide on deploy salt.
fn wallet_deployment_salt(owner: ContractAddress, wallet_id: u32) -> felt252 {
    let mut state = PedersenTrait::new(0);
    state = state.update(owner.into());
    state = state.update(wallet_id.into());
    state = state.update(2);
    state.finalize()
}

#[starknet::interface]
pub trait ILegacyPortfolioManager<TContractState> {
    fn get_wallet_count(self: @TContractState, owner: ContractAddress) -> u32;
}

#[starknet::interface]
pub trait IPortfolioSmartAccountManager<TContractState> {
    fn initialize(ref self: TContractState);
    fn create_wallet(
        ref self: TContractState,
        session_public_key: felt252,
        session_expiry: u64,
    ) -> ContractAddress;
    fn deposit(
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
    fn get_wallet_count(self: @TContractState, owner: ContractAddress) -> u32;
    fn is_registered_wallet(self: @TContractState, owner: ContractAddress, wallet: ContractAddress) -> bool;
    fn get_legacy_wallet_count(self: @TContractState, owner: ContractAddress) -> u32;
    fn is_eligible(self: @TContractState, owner: ContractAddress) -> bool;
    fn get_child_account_class_hash(self: @TContractState) -> starknet::ClassHash;
}

#[starknet::contract]
pub mod PortfolioSmartAccountManager {
    use core::num::traits::Zero;
    use core::traits::TryInto;
    use starknet::{
        ContractAddress, get_caller_address, get_contract_address, SyscallResultTrait,
    };
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess,
        StoragePointerReadAccess, StoragePointerWriteAccess,
    };
    use starknet::syscalls::deploy_syscall;
    use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};
    use super::{
        KUBOFUN_ADMIN, KUBO_TOKEN, KUBO_THRESHOLD, FREE_WALLETS, MAX_WALLETS,
        ILegacyPortfolioManagerDispatcher, ILegacyPortfolioManagerDispatcherTrait,
        wallet_deployment_salt,
    };

    #[storage]
    pub struct Storage {
        child_account_class_hash: starknet::ClassHash,
        legacy_manager: ContractAddress,
        initialized: bool,
        wallets: Map<(ContractAddress, u32), ContractAddress>,
        wallet_count: Map<ContractAddress, u32>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        WalletCreated: WalletCreated,
        Deposited: Deposited,
    }

    #[derive(Drop, starknet::Event)]
    pub struct WalletCreated {
        owner: ContractAddress,
        wallet_id: u32,
        wallet: ContractAddress,
        session_public_key: felt252,
        session_expiry: u64,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Deposited {
        owner: ContractAddress,
        wallet_id: u32,
        token: ContractAddress,
        amount: u128,
    }

    #[constructor]
    fn constructor(ref self: ContractState, child_account_class_hash: starknet::ClassHash, legacy_manager: ContractAddress) {
        assert(!child_account_class_hash.is_zero(), 'CHILD_CLASS_HASH_ZERO');
        assert(!legacy_manager.is_zero(), 'LEGACY_MANAGER_ZERO');
        self.child_account_class_hash.write(child_account_class_hash);
        self.legacy_manager.write(legacy_manager);
        self.initialized.write(false);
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
        IERC20Dispatcher { contract_address: kubo_address() }.balanceOf(owner) >= KUBO_THRESHOLD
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
    impl PortfolioSmartAccountManagerImpl of super::IPortfolioSmartAccountManager<ContractState> {
        // UDC deployment is allowed; only the fixed platform admin can activate the manager.
        fn initialize(ref self: ContractState) {
            assert(get_caller_address() == admin_address(), 'ONLY_PLATFORM_ADMIN');
            assert(!self.initialized.read(), 'ALREADY_INITIALIZED');
            self.initialized.write(true);
        }

        fn create_wallet(
            ref self: ContractState,
            session_public_key: felt252,
            session_expiry: u64,
        ) -> ContractAddress {
            assert(self.initialized.read(), 'MANAGER_NOT_INITIALIZED');
            let owner = get_caller_address();
            assert(!owner.is_zero(), 'OWNER_ZERO');
            assert(session_public_key != 0, 'SESSION_KEY_ZERO');
            assert(session_expiry > starknet::get_block_timestamp(), 'SESSION_EXPIRY');

            let next_id = self.wallet_count.read(owner) + 1;
            let legacy_count = ILegacyPortfolioManagerDispatcher { contract_address: self.legacy_manager.read() }.get_wallet_count(owner);
            let global_wallet_id = legacy_count + next_id;
            if owner != admin_address() {
                assert(global_wallet_id <= MAX_WALLETS, 'WALLET_LIMIT_REACHED');
                if global_wallet_id > FREE_WALLETS {
                    assert(eligible(owner), 'KUBO_THRESHOLD_REQUIRED');
                };
            };

            let manager = get_contract_address();
            let calldata = array![
                owner.into(),
                manager.into(),
                next_id.into(),
                global_wallet_id.into(),
                session_public_key,
                session_expiry.into(),
            ];
            let (wallet, _) = deploy_syscall(
                self.child_account_class_hash.read(),
                wallet_deployment_salt(owner, next_id),
                calldata.span(),
                false,
            ).unwrap_syscall();
            assert(!wallet.is_zero(), 'CHILD_DEPLOY_FAILED');

            self.wallets.write((owner, next_id), wallet);
            self.wallet_count.write(owner, next_id);
            self.emit(WalletCreated {
                owner,
                wallet_id: next_id,
                wallet,
                session_public_key,
                session_expiry,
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
            let wallet = owned_wallet(@self, owner, wallet_id);
            let dispatcher = IERC20Dispatcher { contract_address: token };
            let before_balance = dispatcher.balanceOf(wallet);
            assert(dispatcher.transferFrom(owner, wallet, amount.into()), 'DEPOSIT_TRANSFER_FAILED');
            let after_balance = dispatcher.balanceOf(wallet);
            assert(after_balance >= before_balance, 'DEPOSIT_BALANCE');
            assert(after_balance - before_balance == amount.into(), 'DEPOSIT_AMOUNT_MISMATCH');
            self.emit(Deposited { owner, wallet_id, token, amount });
        }

        fn get_wallet(
            self: @ContractState,
            owner: ContractAddress,
            wallet_id: u32,
        ) -> ContractAddress {
            owned_wallet(self, owner, wallet_id)
        }

        fn get_wallet_count(self: @ContractState, owner: ContractAddress) -> u32 {
            self.wallet_count.read(owner)
        }

        fn is_registered_wallet(self: @ContractState, owner: ContractAddress, wallet: ContractAddress) -> bool {
            let count = self.wallet_count.read(owner);
            let mut id: u32 = 1;
            while id <= count {
                if self.wallets.read((owner, id)) == wallet {
                    return true;
                };
                id += 1;
            };
            false
        }

        fn get_legacy_wallet_count(self: @ContractState, owner: ContractAddress) -> u32 {
            ILegacyPortfolioManagerDispatcher { contract_address: self.legacy_manager.read() }.get_wallet_count(owner)
        }

        fn is_eligible(self: @ContractState, owner: ContractAddress) -> bool {
            eligible(owner)
        }

        fn get_child_account_class_hash(self: @ContractState) -> starknet::ClassHash {
            self.child_account_class_hash.read()
        }
    }
}
