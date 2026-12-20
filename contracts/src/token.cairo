use core::num::traits::Zero;
use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
use starknet::{ContractAddress, get_caller_address};
use openzeppelin_token::erc20::{ERC20Component, ERC20HooksEmptyImpl, DefaultConfig};

const KUBO_FIXED_SUPPLY: u256 = 1_000_000_000_000_000_000_000_000_000;

#[starknet::interface]
pub trait IKuboTokenBurn<TContractState> {
    fn burn_from_custody(ref self: TContractState, amount: u256);
}

#[starknet::contract]
pub mod KuboToken {
    use super::{
        ContractAddress, ERC20Component, ERC20HooksEmptyImpl, DefaultConfig,
        IKuboTokenBurn, KUBO_FIXED_SUPPLY, StoragePointerReadAccess,
        StoragePointerWriteAccess, Zero, get_caller_address,
    };

    component!(path: ERC20Component, storage: erc20, event: ERC20Event);

    // OpenZeppelin ERC-20 standard interface, including camelCase selectors.
    #[abi(embed_v0)]
    impl ERC20MixinImpl = ERC20Component::ERC20MixinImpl<ContractState>;
    impl ERC20InternalImpl = ERC20Component::InternalImpl<ContractState>;

    #[storage]
    pub struct Storage {
        #[substorage(v0)]
        erc20: ERC20Component::Storage,
        authorized_burner: ContractAddress,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        #[flat]
        ERC20Event: ERC20Component::Event,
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
        assert(name.len() > 0 && name.len() <= 100, 'NAME_LENGTH');
        assert(symbol.len() > 0 && symbol.len() <= 10, 'SYMBOL_LENGTH');

        self.erc20.initializer(name, symbol);
        self.erc20.mint(initial_holder, KUBO_FIXED_SUPPLY);
        self.authorized_burner.write(authorized_burner);
    }

    #[abi(embed_v0)]
    impl KuboTokenBurnImpl of IKuboTokenBurn<ContractState> {
        fn burn_from_custody(ref self: ContractState, amount: u256) {
            let caller = get_caller_address();
            assert(caller == self.authorized_burner.read(), 'ONLY_BURNER');
            self.erc20.burn(caller, amount);
        }
    }
}
