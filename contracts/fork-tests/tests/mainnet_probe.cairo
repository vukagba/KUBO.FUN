use kubo_contracts::factory::{IQuoteTokenMetadataDispatcher, IQuoteTokenMetadataDispatcherTrait};
use starknet::{get_execution_info, ContractAddress};

const SN_MAIN: felt252 = 0x534e5f4d41494e;
const STRK: felt252 =
    0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d;
const USDC: felt252 =
    0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb;

#[test]
#[fork("KUBO_MAINNET_PINNED")]
fn pinned_mainnet_fork_reads_real_kubo_dependencies() {
    let chain_id = get_execution_info().unbox().tx_info.chain_id;
    assert(chain_id == SN_MAIN, 'FORK_NOT_STARKNET_MAINNET');

    let strk_address: ContractAddress = STRK.try_into().unwrap();
    let usdc_address: ContractAddress = USDC.try_into().unwrap();
    assert(
        IQuoteTokenMetadataDispatcher { contract_address: strk_address }.decimals() == 18,
        'MAINNET_STRK_DECIMALS',
    );
    assert(
        IQuoteTokenMetadataDispatcher { contract_address: usdc_address }.decimals() == 6,
        'MAINNET_USDC_DECIMALS',
    );
}
