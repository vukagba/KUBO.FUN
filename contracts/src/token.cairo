use core::num::traits::Zero;
use starknet::storage::{
    Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
    StoragePointerWriteAccess,
};
use starknet::{ContractAddress, get_caller_address};

const KUBO_FIXED_SUPPLY: u256 = 1000000000000000000000000000;

#[starknet::interface]
pub trait IKuboToken<TContractState> {
    fn name(self: @TContractState) -> ByteArray;
    fn symbol(self: @TContractState) -> ByteArray;
    fn decimals(self: @TContractState) -> u8;
    fn total_supply(self: @TContractState) -> u256;
    fn totalSupply(self: @TContractState) -> u256;
    fn balance_of(self: @TContractState, account: ContractAddress) -> u256;
    fn balanceOf(self: @TContractState, account: ContractAddress) -> u256;
    fn allowance(
        self: @TContractState, owner: ContractAddress, spender: ContractAddress,
    ) -> u256;
    fn transfer(ref self: TContractState, recipient: ContractAddress, amount: u256) -> bool;
    fn approve(ref self: TContractState, spender: ContractAddress, amount: u256) -> bool;
    fn transfer_from(
        ref self: TContractState, sender: ContractAddress, recipient: ContractAddress, amount: u256,
    ) -> bool;
    fn transferFrom(
        ref self: TContractState, sender: ContractAddress, recipient: ContractAddress, amount: u256,
    ) -> bool;
    fn burn_from_custody(ref self: TContractState, amount: u256);
}

#[starknet::contract]
pub mod KuboToken {
    use super::{
        ContractAddress, IKuboToken, KUBO_FIXED_SUPPLY, Map, StorageMapReadAccess,
        StorageMapWriteAccess, StoragePointerReadAccess, StoragePointerWriteAccess,
        Zero, get_caller_address,
    };

    #[storage]
    pub struct Storage {
        name: ByteArray,
        symbol: ByteArray,
        total_supply: u256,
        balances: Map<ContractAddress, u256>,
        allowances: Map<(ContractAddress, ContractAddress), u256>,
        authorized_burner: ContractAddress,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        Transfer: Transfer,
        Approval: Approval,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Transfer {
        #[key]
        from: ContractAddress,
        #[key]
        to: ContractAddress,
        value: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Approval {
        #[key]
        owner: ContractAddress,
        #[key]
        spender: ContractAddress,
        value: u256,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        name: ByteArray,
        symbol: ByteArray,
        initial_holder: ContractAddress,
        authorized_burner: ContractAddress,
    ) {
        assert(!initial_holder.is_zero(), 'HOLDER_ZERO');
        assert(!authorized_burner.is_zero(), 'BURNER_ZERO');
        assert(name.len() > 0 && name.len() <= 31, 'NAME_LENGTH');
        assert(symbol.len() > 0 && symbol.len() <= 10, 'SYMBOL_LENGTH');

        self.name.write(name);
        self.symbol.write(symbol);
        self.authorized_burner.write(authorized_burner);
        self.total_supply.write(KUBO_FIXED_SUPPLY);
        self.balances.write(initial_holder, KUBO_FIXED_SUPPLY);
        self.emit(
            Transfer {
                from: Zero::zero(),
                to: initial_holder,
                value: KUBO_FIXED_SUPPLY,
            },
        );
    }

    #[abi(embed_v0)]
    impl KuboTokenImpl of IKuboToken<ContractState> {
        fn name(self: @ContractState) -> ByteArray {
            self.name.read()
        }

        fn symbol(self: @ContractState) -> ByteArray {
            self.symbol.read()
        }

        fn decimals(self: @ContractState) -> u8 {
            18
        }

        fn total_supply(self: @ContractState) -> u256 {
            self.total_supply.read()
        }

        fn totalSupply(self: @ContractState) -> u256 {
            self.total_supply.read()
        }

        fn balance_of(self: @ContractState, account: ContractAddress) -> u256 {
            self.balances.read(account)
        }

        fn balanceOf(self: @ContractState, account: ContractAddress) -> u256 {
            self.balances.read(account)
        }

        fn allowance(
            self: @ContractState, owner: ContractAddress, spender: ContractAddress,
        ) -> u256 {
            self.allowances.read((owner, spender))
        }

        fn transfer(
            ref self: ContractState, recipient: ContractAddress, amount: u256,
        ) -> bool {
            let sender = get_caller_address();
            assert(!recipient.is_zero(), 'RECIPIENT_ZERO');
            let sender_balance = self.balances.read(sender);
            assert(sender_balance >= amount, 'INSUFFICIENT_BALANCE');

            self.balances.write(sender, sender_balance - amount);
            self.balances.write(recipient, self.balances.read(recipient) + amount);
            self.emit(
                Transfer {
                    from: sender,
                    to: recipient,
                    value: amount,
                },
            );
            true
        }

        fn approve(
            ref self: ContractState, spender: ContractAddress, amount: u256,
        ) -> bool {
            assert(!spender.is_zero(), 'SPENDER_ZERO');
            let owner = get_caller_address();
            self.allowances.write((owner, spender), amount);
            self.emit(Approval { owner, spender, value: amount });
            true
        }

        fn transfer_from(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) -> bool {
            assert(!sender.is_zero(), 'SENDER_ZERO');
            assert(!recipient.is_zero(), 'RECIPIENT_ZERO');
            let spender = get_caller_address();
            let allowed = self.allowances.read((sender, spender));
            assert(allowed >= amount, 'INSUFFICIENT_ALLOWANCE');

            let sender_balance = self.balances.read(sender);
            assert(sender_balance >= amount, 'INSUFFICIENT_BALANCE');

            self.allowances.write((sender, spender), allowed - amount);
            self.balances.write(sender, sender_balance - amount);
            self.balances.write(recipient, self.balances.read(recipient) + amount);
            self.emit(
                Transfer {
                    from: sender,
                    to: recipient,
                    value: amount,
                },
            );
            true
        }

        fn transferFrom(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) -> bool {
            let spender = get_caller_address();
            assert(!sender.is_zero(), 'SENDER_ZERO');
            assert(!recipient.is_zero(), 'RECIPIENT_ZERO');
            let allowed = self.allowances.read((sender, spender));
            assert(allowed >= amount, 'INSUFFICIENT_ALLOWANCE');

            let sender_balance = self.balances.read(sender);
            assert(sender_balance >= amount, 'INSUFFICIENT_BALANCE');

            self.allowances.write((sender, spender), allowed - amount);
            self.balances.write(sender, sender_balance - amount);
            self.balances.write(recipient, self.balances.read(recipient) + amount);
            self.emit(
                Transfer {
                    from: sender,
                    to: recipient,
                    value: amount,
                },
            );
            true
        }
        fn burn_from_custody(ref self: ContractState, amount: u256) {
            let burner = get_caller_address();
            assert(burner == self.authorized_burner.read(), 'ONLY_BURNER');
            let balance = self.balances.read(burner);
            assert(balance >= amount, 'BURN_BALANCE');
            self.balances.write(burner, balance - amount);
            self.total_supply.write(self.total_supply.read() - amount);
            self.emit(
                Transfer {
                    from: burner,
                    to: Zero::zero(),
                    value: amount,
                },
            );
        }

    }
}
