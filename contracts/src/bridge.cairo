use core::num::traits::Zero;
use starknet::storage::{
    Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
    StoragePointerWriteAccess,
};
use starknet::{ContractAddress, get_caller_address, get_contract_address};
use starknet::SyscallResultTrait;
use starknet::syscalls::send_message_to_l1_syscall;
use ekubo::interfaces::erc20::{IERC20Dispatcher, IERC20DispatcherTrait};

/// Token-side bridge mint/burn interface. The bridge contract must be configured
/// as the token's authorized minter/burner before a mapping is enabled.
#[starknet::interface]
pub trait IBridgeMintBurn<TContractState> {
    fn mint(ref self: TContractState, recipient: ContractAddress, amount: u256);
    fn burn_from_custody(ref self: TContractState, amount: u256);
}

#[starknet::interface]
pub trait IKuboFunStarknetBridge<TContractState> {
    fn set_l1_endpoint(ref self: TContractState, l1_bridge: felt252);
    fn set_asset_mapping(
        ref self: TContractState,
        l1_token: felt252,
        l2_token: ContractAddress,
        enabled: bool,
    );
    fn set_paused(ref self: TContractState, value: bool);
    fn withdraw_to_l1(
        ref self: TContractState,
        l2_token: ContractAddress,
        amount: u256,
        l1_recipient: felt252,
    );
    fn get_admin(self: @TContractState) -> ContractAddress;
    fn is_paused(self: @TContractState) -> bool;
}

const MAX_FELT: felt252 = 0x07ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00;

#[starknet::contract]
pub mod KuboFunStarknetBridge {
    use super::{
        ContractAddress, IERC20Dispatcher, IERC20DispatcherTrait,
        IBridgeMintBurnDispatcher, IBridgeMintBurnDispatcherTrait,
        get_caller_address, get_contract_address,
        send_message_to_l1_syscall, SyscallResultTrait, Zero, MAX_FELT,
        Map, StorageMapReadAccess, StorageMapWriteAccess,
        StoragePointerReadAccess, StoragePointerWriteAccess,
    };

    #[storage]
    pub struct Storage {
        admin: ContractAddress,
        l1_bridge: felt252,
        paused: bool,
        next_withdrawal_nonce: felt252,
        l1_token_for_l2_token: Map<ContractAddress, felt252>,
        l2_token_for_l1_token: Map<felt252, ContractAddress>,
        enabled_l2_token: Map<ContractAddress, bool>,
        consumed_l1_deposit_nonce: Map<felt252, bool>,
        consumed_l1_withdrawal_nonce: Map<felt252, bool>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        L1EndpointUpdated: L1EndpointUpdated,
        AssetMappingUpdated: AssetMappingUpdated,
        PauseUpdated: PauseUpdated,
        DepositedFromL1: DepositedFromL1,
        WithdrawnToL1: WithdrawnToL1,
    }

    #[derive(Drop, starknet::Event)]
    pub struct L1EndpointUpdated {
        l1_bridge: felt252,
    }

    #[derive(Drop, starknet::Event)]
    pub struct AssetMappingUpdated {
        #[key]
        l1_token: felt252,
        #[key]
        l2_token: ContractAddress,
        enabled: bool,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PauseUpdated {
        paused: bool,
    }

    #[derive(Drop, starknet::Event)]
    pub struct DepositedFromL1 {
        #[key]
        l1_token: felt252,
        #[key]
        l2_token: ContractAddress,
        recipient: ContractAddress,
        amount: u256,
        nonce: felt252,
    }

    #[derive(Drop, starknet::Event)]
    pub struct WithdrawnToL1 {
        #[key]
        l2_token: ContractAddress,
        #[key]
        l1_token: felt252,
        recipient: felt252,
        amount: u256,
        nonce: felt252,
    }

    #[constructor]
    fn constructor(ref self: ContractState, admin: ContractAddress, l1_bridge: felt252) {
        assert(!admin.is_zero(), 'ADMIN_ZERO');
        assert(!l1_bridge.is_zero(), 'L1_BRIDGE_INVALID');
        let l1_bridge_u256: u256 = l1_bridge.into();
        assert(l1_bridge_u256 <= MAX_FELT.into(), 'L1_BRIDGE_INVALID');
        self.admin.write(admin);
        self.l1_bridge.write(l1_bridge);
        self.paused.write(true);
        self.next_withdrawal_nonce.write(0);
    }

    fn only_admin(self: @ContractState) {
        assert(get_caller_address() == self.admin.read(), 'ONLY_ADMIN');
    }

    fn assert_not_paused(self: @ContractState) {
        assert(!self.paused.read(), 'BRIDGE_PAUSED');
    }

    #[abi(embed_v0)]
    impl KuboFunStarknetBridgeImpl of super::IKuboFunStarknetBridge<ContractState> {
        fn set_l1_endpoint(ref self: ContractState, l1_bridge: felt252) {
            only_admin(@self);
            assert(!l1_bridge.is_zero(), 'L1_BRIDGE_INVALID');
            let l1_bridge_u256: u256 = l1_bridge.into();
            assert(l1_bridge_u256 <= MAX_FELT.into(), 'L1_BRIDGE_INVALID');
            self.l1_bridge.write(l1_bridge);
            self.emit(Event::L1EndpointUpdated(L1EndpointUpdated { l1_bridge }));
        }

        fn set_asset_mapping(
            ref self: ContractState,
            l1_token: felt252,
            l2_token: ContractAddress,
            enabled: bool,
        ) {
            only_admin(@self);
            assert(!l1_token.is_zero(), 'L1_TOKEN_INVALID');
            let l1_token_u256: u256 = l1_token.into();
            assert(l1_token_u256 <= MAX_FELT.into(), 'L1_TOKEN_INVALID');
            assert(!l2_token.is_zero(), 'L2_TOKEN_ZERO');

            let old_l1 = self.l1_token_for_l2_token.read(l2_token);
            assert(old_l1 == 0 || old_l1 == l1_token, 'L2_TOKEN_ALREADY_MAPPED');
            let old_l2 = self.l2_token_for_l1_token.read(l1_token);
            if !old_l2.is_zero() && old_l2 != l2_token {
                self.enabled_l2_token.write(old_l2, false);
                self.l1_token_for_l2_token.write(old_l2, 0);
            };
            self.l1_token_for_l2_token.write(l2_token, l1_token);
            self.l2_token_for_l1_token.write(l1_token, l2_token);
            self.enabled_l2_token.write(l2_token, enabled);
            self.emit(Event::AssetMappingUpdated(AssetMappingUpdated {
                l1_token, l2_token, enabled,
            }));
        }

        fn set_paused(ref self: ContractState, value: bool) {
            only_admin(@self);
            self.paused.write(value);
            self.emit(Event::PauseUpdated(PauseUpdated { paused: value }));
        }

        fn withdraw_to_l1(
            ref self: ContractState,
            l2_token: ContractAddress,
            amount: u256,
            l1_recipient: felt252,
        ) {
            assert_not_paused(@self);
            assert(self.enabled_l2_token.read(l2_token), 'ASSET_DISABLED');
            assert(amount > 0, 'AMOUNT_ZERO');
            assert(!l1_recipient.is_zero(), 'L1_RECIPIENT_INVALID');
            let l1_recipient_u256: u256 = l1_recipient.into();
            assert(l1_recipient_u256 <= MAX_FELT.into(), 'L1_RECIPIENT_INVALID');

            // The Ethereum endpoint encodes amount as one uint256/felt payload
            // element. Restrict it to the Starknet felt range to keep both sides
            // byte-for-byte compatible and avoid ambiguous limb encoding.
            assert(amount <= MAX_FELT.into(), 'AMOUNT_TOO_LARGE');
            let caller = get_caller_address();
            let token = IERC20Dispatcher { contract_address: l2_token };
            assert(token.transferFrom(caller, get_contract_address(), amount), 'TOKEN_ESCROW_FAILED');

            let bridge_token = IBridgeMintBurnDispatcher { contract_address: l2_token };
            bridge_token.burn_from_custody(amount);

            let l1_token = self.l1_token_for_l2_token.read(l2_token);
            assert(l1_token != 0, 'L1_TOKEN_NOT_MAPPED');
            let nonce = self.next_withdrawal_nonce.read() + 1;
            self.next_withdrawal_nonce.write(nonce);

            let payload = array![
                l1_token,
                l2_token.into(),
                l1_recipient,
                amount.low.into(),
                nonce,
            ];
            // The L1 destination is the configured Ethereum bridge contract;
            // the recipient is carried inside the authenticated message payload.
            let _ = send_message_to_l1_syscall(self.l1_bridge.read(), payload.span()).unwrap_syscall();
            self.emit(Event::WithdrawnToL1(WithdrawnToL1 {
                l2_token, l1_token, recipient: l1_recipient, amount, nonce,
            }));
        }

        fn get_admin(self: @ContractState) -> ContractAddress {
            self.admin.read()
        }

        fn is_paused(self: @ContractState) -> bool {
            self.paused.read()
        }
    }

    /// @notice Ethereum -> Starknet deposit handler. Only the configured L1
    /// bridge can invoke it through Starknet Core's authenticated L1 messaging.
    #[l1_handler]
    fn deposit_from_l1(
        ref self: ContractState,
        from_address: felt252,
        l1_token: felt252,
        l2_token: ContractAddress,
        recipient: ContractAddress,
        amount: felt252,
        nonce: felt252,
    ) {
        assert_not_paused(@self);
        assert(from_address == self.l1_bridge.read(), 'UNTRUSTED_L1_SENDER');
        assert(self.enabled_l2_token.read(l2_token), 'ASSET_DISABLED');
        assert(self.l2_token_for_l1_token.read(l1_token) == l2_token, 'ASSET_MAPPING_MISMATCH');
        assert(!recipient.is_zero(), 'RECIPIENT_ZERO');
        assert(!amount.is_zero(), 'AMOUNT_INVALID');
        let amount_u256: u256 = amount.into();
        assert(amount_u256 <= MAX_FELT.into(), 'AMOUNT_INVALID');
        assert(nonce != 0, 'NONCE_ZERO');
        assert(!self.consumed_l1_deposit_nonce.read(nonce), 'DEPOSIT_REPLAY');
        self.consumed_l1_deposit_nonce.write(nonce, true);

        let bridge_token = IBridgeMintBurnDispatcher { contract_address: l2_token };
        bridge_token.mint(recipient, amount.into());

        self.emit(Event::DepositedFromL1(DepositedFromL1 {
            l1_token, l2_token, recipient, amount: amount.into(), nonce,
        }));
    }
}
