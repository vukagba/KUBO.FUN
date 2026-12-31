use core::num::traits::Zero;
use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
use starknet::{ContractAddress, get_caller_address};
use openzeppelin_token::erc20::{ERC20Component, ERC20HooksEmptyImpl, DefaultConfig};

#[starknet::interface]
pub trait IKuboBridgeWrappedToken<TContractState> {
    fn mint(ref self: TContractState, recipient: ContractAddress, amount: u256);
    fn burn_from_custody(ref self: TContractState, amount: u256);
    fn set_bridge(ref self: TContractState, bridge: ContractAddress);
}

#[starknet::contract]
pub mod KuboBridgeWrappedToken {
    use super::{
        ContractAddress, ERC20Component, ERC20HooksEmptyImpl, DefaultConfig,
        StoragePointerReadAccess, StoragePointerWriteAccess, Zero, get_caller_address,
    };

    component!(path: ERC20Component, storage: erc20, event: ERC20Event);

    #[abi(embed_v0)]
    impl ERC20MixinImpl = ERC20Component::ERC20MixinImpl<ContractState>;
    impl ERC20InternalImpl = ERC20Component::InternalImpl<ContractState>;

    #[storage]
    pub struct Storage {
        #[substorage(v0)]
        erc20: ERC20Component::Storage,
        bridge: ContractAddress,
        admin: ContractAddress,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        #[flat]
        ERC20Event: ERC20Component::Event,
        BridgeUpdated: BridgeUpdated,
    }

    #[derive(Drop, starknet::Event)]
    pub struct BridgeUpdated {
        previous_bridge: ContractAddress,
        new_bridge: ContractAddress,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        name: ByteArray,
        symbol: ByteArray,
        admin: ContractAddress,
        bridge: ContractAddress,
    ) {
        assert(!admin.is_zero(), 'ADMIN_ZERO');
        assert(!bridge.is_zero(), 'BRIDGE_ZERO');
        assert(name.len() > 0 && name.len() <= 100, 'NAME_LENGTH');
        assert(symbol.len() > 0 && symbol.len() <= 10, 'SYMBOL_LENGTH');
        self.erc20.initializer(name, symbol);
        self.admin.write(admin);
        self.bridge.write(bridge);
    }

    #[abi(embed_v0)]
    impl KuboBridgeWrappedTokenImpl of super::IKuboBridgeWrappedToken<ContractState> {
        fn mint(ref self: ContractState, recipient: ContractAddress, amount: u256) {
            assert(get_caller_address() == self.bridge.read(), 'ONLY_BRIDGE');
            assert(!recipient.is_zero(), 'RECIPIENT_ZERO');
            assert(amount > 0, 'AMOUNT_ZERO');
            self.erc20.mint(recipient, amount);
        }

        fn burn_from_custody(ref self: ContractState, amount: u256) {
            assert(get_caller_address() == self.bridge.read(), 'ONLY_BRIDGE');
            assert(amount > 0, 'AMOUNT_ZERO');
            self.erc20.burn(get_caller_address(), amount);
        }

        fn set_bridge(ref self: ContractState, bridge: ContractAddress) {
            assert(get_caller_address() == self.admin.read(), 'ONLY_ADMIN');
            assert(!bridge.is_zero(), 'BRIDGE_ZERO');
            let previous_bridge = self.bridge.read();
            self.bridge.write(bridge);
            self.emit(Event::BridgeUpdated(BridgeUpdated { previous_bridge, new_bridge: bridge }));
        }
    }
}
