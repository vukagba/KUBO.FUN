use core::num::traits::Zero;
use starknet::storage::{
    Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
    StoragePointerWriteAccess,
};
use starknet::{ContractAddress, get_caller_address, get_contract_address};
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};

#[starknet::interface]
pub trait IKuboRewardsDistributor<TContractState> {
    fn register_funding(ref self: TContractState, reward_token: ContractAddress, amount: u128);
    fn start_distribution(ref self: TContractState, reward_token: ContractAddress) -> u64;
    fn set_claimable(
        ref self: TContractState,
        reward_token: ContractAddress,
        epoch: u64,
        account: ContractAddress,
        amount: u128,
    );
    fn claim(ref self: TContractState, reward_token: ContractAddress, epoch: u64) -> u128;
    fn claim_all(ref self: TContractState, reward_token: ContractAddress) -> u128;
    fn get_claimable_total(self: @TContractState, reward_token: ContractAddress, account: ContractAddress) -> u128;
    fn get_undistributed(self: @TContractState, reward_token: ContractAddress) -> u128;
    fn get_current_epoch(self: @TContractState, reward_token: ContractAddress) -> u64;
    fn get_epoch_funded(self: @TContractState, reward_token: ContractAddress, epoch: u64) -> u128;
    fn get_epoch_allocated(self: @TContractState, reward_token: ContractAddress, epoch: u64) -> u128;
    fn get_claimable(self: @TContractState, reward_token: ContractAddress, epoch: u64, account: ContractAddress) -> u128;
}

#[starknet::contract]
pub mod KuboRewardsDistributor {
    use super::{
        ContractAddress, IERC20Dispatcher, IERC20DispatcherTrait, IKuboRewardsDistributor,
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess, Zero, get_caller_address, get_contract_address,
    };

    #[storage]
    pub struct Storage {
        factory: ContractAddress,
        creator: ContractAddress,
        custody: ContractAddress,
        undistributed: Map<ContractAddress, u128>,
        current_epoch: Map<ContractAddress, u64>,
        epoch_funded: Map<(ContractAddress, u64), u128>,
        epoch_allocated: Map<(ContractAddress, u64), u128>,
        claimable: Map<(ContractAddress, u64, ContractAddress), u128>,
        claimable_total: Map<(ContractAddress, ContractAddress), u128>,
        claimed: Map<(ContractAddress, u64, ContractAddress), bool>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        RewardsFunded: RewardsFunded,
        DistributionStarted: DistributionStarted,
        ClaimAllocationSet: ClaimAllocationSet,
        RewardsClaimed: RewardsClaimed,
    }

    #[derive(Drop, starknet::Event)]
    pub struct RewardsFunded {
        reward_token: ContractAddress,
        amount: u128,
        total_undistributed: u128,
    }

    #[derive(Drop, starknet::Event)]
    pub struct DistributionStarted {
        reward_token: ContractAddress,
        epoch: u64,
        funded: u128,
    }

    #[derive(Drop, starknet::Event)]
    pub struct ClaimAllocationSet {
        reward_token: ContractAddress,
        epoch: u64,
        account: ContractAddress,
        amount: u128,
    }

    #[derive(Drop, starknet::Event)]
    pub struct RewardsClaimed {
        reward_token: ContractAddress,
        epoch: u64,
        account: ContractAddress,
        amount: u128,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        factory: ContractAddress,
        creator: ContractAddress,
        custody: ContractAddress,
    ) {
        assert(!factory.is_zero(), 'FACTORY_ZERO');
        assert(!creator.is_zero(), 'CREATOR_ZERO');
        assert(!custody.is_zero(), 'CUSTODY_ZERO');
        self.factory.write(factory);
        self.creator.write(creator);
        self.custody.write(custody);
    }

    #[abi(embed_v0)]
    impl RewardsDistributorImpl of IKuboRewardsDistributor<ContractState> {
        fn register_funding(
            ref self: ContractState, reward_token: ContractAddress, amount: u128,
        ) {
            assert(get_caller_address() == self.custody.read(), 'ONLY_CUSTODY');
            assert(!reward_token.is_zero() && amount > 0, 'INVALID_FUNDING');
            let next = self.undistributed.read(reward_token) + amount;
            let balance = IERC20Dispatcher { contract_address: reward_token }
                .balanceOf(get_contract_address());
            assert(balance >= next.into(), 'FUNDING_NOT_RECEIVED');
            self.undistributed.write(reward_token, next);
            self.emit(RewardsFunded { reward_token, amount, total_undistributed: next });
        }

        fn start_distribution(
            ref self: ContractState, reward_token: ContractAddress,
        ) -> u64 {
            assert(get_caller_address() == self.creator.read(), 'ONLY_CREATOR');
            let previous_epoch = self.current_epoch.read(reward_token);
            if previous_epoch > 0 {
                assert(
                    self.epoch_allocated.read((reward_token, previous_epoch))
                        == self.epoch_funded.read((reward_token, previous_epoch)),
                    'PREVIOUS_EPOCH_NOT_FULLY_ALLOCATED',
                );
            }
            let funded = self.undistributed.read(reward_token);
            assert(funded > 0, 'NO_UNDISTRIBUTED_REWARDS');
            let epoch = previous_epoch + 1;
            self.current_epoch.write(reward_token, epoch);
            self.epoch_funded.write((reward_token, epoch), funded);
            self.undistributed.write(reward_token, 0);
            self.emit(DistributionStarted { reward_token, epoch, funded });
            epoch
        }

        fn set_claimable(
            ref self: ContractState,
            reward_token: ContractAddress,
            epoch: u64,
            account: ContractAddress,
            amount: u128,
        ) {
            assert(get_caller_address() == self.creator.read(), 'ONLY_CREATOR');
            assert(!account.is_zero(), 'INVALID_ALLOCATION');
            assert(self.current_epoch.read(reward_token) == epoch, 'INVALID_EPOCH');
            let key = (reward_token, epoch, account);
            assert(!self.claimed.read(key), 'ALREADY_CLAIMED');
            let previous = self.claimable.read(key);
            let allocated = self.epoch_allocated.read((reward_token, epoch));
            let next_allocated = allocated - previous + amount;
            assert(next_allocated <= self.epoch_funded.read((reward_token, epoch)), 'OVER_ALLOCATED');
            self.claimable.write(key, amount);
            let total_key = (reward_token, account);
            self.claimable_total.write(
                total_key,
                self.claimable_total.read(total_key) - previous + amount,
            );
            self.epoch_allocated.write((reward_token, epoch), next_allocated);
            self.emit(ClaimAllocationSet { reward_token, epoch, account, amount });
        }

        fn claim(
            ref self: ContractState, reward_token: ContractAddress, epoch: u64,
        ) -> u128 {
            let account = get_caller_address();
            let key = (reward_token, epoch, account);
            assert(!self.claimed.read(key), 'ALREADY_CLAIMED');
            let amount = self.claimable.read(key);
            assert(amount > 0, 'NOTHING_TO_CLAIM');
            self.claimed.write(key, true);
            let total_key = (reward_token, account);
            self.claimable_total.write(total_key, self.claimable_total.read(total_key) - amount);
            assert(
                IERC20Dispatcher { contract_address: reward_token }
                    .transfer(account, amount.into()),
                'REWARD_TRANSFER',
            );
            self.emit(RewardsClaimed { reward_token, epoch, account, amount });
            amount
        }

        fn claim_all(
            ref self: ContractState, reward_token: ContractAddress,
        ) -> u128 {
            let account = get_caller_address();
            let current_epoch = self.current_epoch.read(reward_token);
            let mut epoch = 1_u64;
            let mut total_claimed = 0_u128;
            while epoch <= current_epoch {
                let key = (reward_token, epoch, account);
                let amount = self.claimable.read(key);
                if amount > 0 && !self.claimed.read(key) {
                    self.claimed.write(key, true);
                    assert(
                        IERC20Dispatcher { contract_address: reward_token }
                            .transfer(account, amount.into()),
                        'REWARD_TRANSFER',
                    );
                    total_claimed += amount;
                    self.emit(RewardsClaimed { reward_token, epoch, account, amount });
                }
                epoch += 1;
            };
            assert(total_claimed > 0, 'NOTHING_TO_CLAIM');
            self.claimable_total.write((reward_token, account), 0);
            total_claimed
        }

        fn get_claimable_total(
            self: @ContractState,
            reward_token: ContractAddress,
            account: ContractAddress,
        ) -> u128 {
            self.claimable_total.read((reward_token, account))
        }

        fn get_undistributed(
            self: @ContractState, reward_token: ContractAddress,
        ) -> u128 {
            self.undistributed.read(reward_token)
        }

        fn get_current_epoch(
            self: @ContractState, reward_token: ContractAddress,
        ) -> u64 {
            self.current_epoch.read(reward_token)
        }

        fn get_epoch_funded(
            self: @ContractState, reward_token: ContractAddress, epoch: u64,
        ) -> u128 {
            self.epoch_funded.read((reward_token, epoch))
        }

        fn get_epoch_allocated(
            self: @ContractState, reward_token: ContractAddress, epoch: u64,
        ) -> u128 {
            self.epoch_allocated.read((reward_token, epoch))
        }

        fn get_claimable(
            self: @ContractState,
            reward_token: ContractAddress,
            epoch: u64,
            account: ContractAddress,
        ) -> u128 {
            self.claimable.read((reward_token, epoch, account))
        }
    }
}
