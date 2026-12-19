-- Bridge wallet verification hardening.
-- EVM and Solana legacy rows may have received verified_at from the old
-- database default without a fresh wallet signature. Require re-verification.
-- Starknet rows are retained because they are mirrored from wallet-auth identities.

alter table public.bridge_wallets
  alter column verified_at drop default,
  alter column verified_at drop not null;

update public.bridge_wallets
set verified_at = null
where chain_id <> 'SN_MAIN';

comment on column public.bridge_wallets.verified_at is
  'Set only by trusted server code after successful chain-specific wallet ownership proof. NULL means the wallet must be verified again.';
