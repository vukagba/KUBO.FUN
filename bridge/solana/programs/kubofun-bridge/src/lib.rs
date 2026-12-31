use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("11111111111111111111111111111111");

pub const VALIDATOR_COUNT: usize = 7;
pub const DEFAULT_THRESHOLD: u8 = 5;
pub const PROTOCOL_VERSION: u8 = 1;
const CONFIG_SPACE: usize = 8 + 32 + (32 * VALIDATOR_COUNT) + 1 + 1 + 1;
const ASSET_SPACE: usize = 8 + 32 + 32 + 1;
const REPLAY_SPACE: usize = 8 + 32 + 1;
const REMOTE_ASSET_SPACE: usize = 8 + 8 + 32 + 32 + 1 + 1;

#[program]
pub mod kubofun_bridge {
    use super::*;

    pub fn initialize(
        ctx: Context<Initialize>,
        validators: [Pubkey; VALIDATOR_COUNT],
        threshold: u8,
    ) -> Result<()> {
        validate_validator_set(&validators, threshold)?;
        let config = &mut ctx.accounts.config;
        config.authority = ctx.accounts.authority.key();
        config.validators = validators;
        config.threshold = threshold;
        config.paused = true;
        config.bump = ctx.bumps.config;
        emit!(BridgeInitialized { authority: config.authority, threshold });
        Ok(())
    }

    pub fn set_paused(ctx: Context<AdminConfig>, paused: bool) -> Result<()> {
        ctx.accounts.config.paused = paused;
        emit!(PauseChanged { paused, authority: ctx.accounts.authority.key() });
        Ok(())
    }

    pub fn set_validator_set(
        ctx: Context<AdminConfig>,
        validators: [Pubkey; VALIDATOR_COUNT],
        threshold: u8,
    ) -> Result<()> {
        validate_validator_set(&validators, threshold)?;
        let config = &mut ctx.accounts.config;
        config.validators = validators;
        config.threshold = threshold;
        emit!(ValidatorSetChanged { threshold, validators });
        Ok(())
    }

    pub fn register_asset(ctx: Context<RegisterAsset>) -> Result<()> {
        let asset = &mut ctx.accounts.asset;
        asset.mint = ctx.accounts.mint.key();
        asset.enabled = true;
        asset.bump = ctx.bumps.asset;
        emit!(AssetRegistrationChanged { mint: asset.mint, enabled: true });
        Ok(())
    }

    pub fn register_remote_asset(ctx: Context<RegisterRemoteAsset>, source_chain_id: u64, source_token: [u8; 32]) -> Result<()> {
        require!(source_chain_id != 0, BridgeError::InvalidSource);
        let mapping = &mut ctx.accounts.remote_asset;
        mapping.source_chain_id = source_chain_id;
        mapping.source_token = source_token;
        mapping.local_mint = ctx.accounts.mint.key();
        mapping.enabled = true;
        mapping.bump = ctx.bumps.remote_asset;
        emit!(RemoteAssetRegistrationChanged { source_chain_id, source_token, local_mint: mapping.local_mint, enabled: true });
        Ok(())
    }
    pub fn set_asset_enabled(ctx: Context<SetAssetEnabled>, enabled: bool) -> Result<()> {
        ctx.accounts.asset.enabled = enabled;
        emit!(AssetRegistrationChanged { mint: ctx.accounts.mint.key(), enabled });
        Ok(())
    }

    // Solana -> destination chain. Only the legacy SPL Token program is accepted.
    pub fn lock(
        ctx: Context<Lock>,
        destination_chain_id: u64,
        destination_bridge: [u8; 32],
        destination_token: [u8; 32],
        destination_recipient: [u8; 32],
        amount: u64,
        nonce: u64,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, BridgeError::Paused);
        require!(ctx.accounts.asset.enabled, BridgeError::AssetDisabled);
        require!(amount > 0, BridgeError::InvalidAmount);
        require!(destination_chain_id != 0, BridgeError::InvalidDestination);

        let transfer_id = transfer_digest(
            1, // Solana source-chain domain identifier
            ctx.program_id,
            destination_chain_id,
            &destination_bridge,
            &ctx.accounts.mint.key().to_bytes(),
            &destination_token,
            &destination_recipient,
            amount,
            nonce,
        );

        let cpi_accounts = Transfer {
            from: ctx.accounts.user_token_account.to_account_info(),
            to: ctx.accounts.vault.to_account_info(),
            authority: ctx.accounts.user.to_account_info(),
        };
        token::transfer(
            CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts),
            amount,
        )?;

        emit!(TransferLocked {
            transfer_id,
            source_chain_id: 1,
            destination_chain_id,
            mint: ctx.accounts.mint.key(),
            destination_token,
            sender: ctx.accounts.user.key(),
            destination_recipient,
            amount,
            nonce,
            protocol_version: PROTOCOL_VERSION,
        });
        Ok(())
    }

    // Destination -> Solana. Each validator must be a distinct transaction signer.
    // Solana runtime verifies the Ed25519 transaction signatures before execution.
    pub fn release(
        ctx: Context<Release>,
        source_chain_id: u64,
        source_bridge: [u8; 32],
        source_token: [u8; 32],
        amount: u64,
        nonce: u64,
    ) -> Result<()> {
        require!(!ctx.accounts.config.paused, BridgeError::Paused);
        require!(ctx.accounts.asset.enabled, BridgeError::AssetDisabled);
        require!(ctx.accounts.remote_asset.enabled, BridgeError::AssetDisabled);
        require!(ctx.accounts.remote_asset.local_mint == ctx.accounts.mint.key(), BridgeError::RemoteAssetMismatch);
        require!(amount > 0, BridgeError::InvalidAmount);
        require!(source_chain_id != 0, BridgeError::InvalidSource);

        let transfer_id = transfer_digest(
            source_chain_id,
            &Pubkey::new_from_array(source_bridge),
            1, // Solana destination-chain domain identifier
            ctx.program_id.as_ref(),
            &source_token,
            &ctx.accounts.mint.key().to_bytes(),
            ctx.accounts.recipient.key().as_ref(),
            amount,
            nonce,
        );

        let mut approved = 0u8;
        let mut previous: Option<Pubkey> = None;
        for account in ctx.remaining_accounts.iter() {
            require!(account.is_signer, BridgeError::ValidatorDidNotSign);
            let key = *account.key;
            require!(ctx.accounts.config.validators.contains(&key), BridgeError::UnknownValidator);
            if let Some(prev) = previous {
                require!(prev < key, BridgeError::ValidatorsNotSorted);
            }
            previous = Some(key);
            approved = approved.checked_add(1).ok_or(BridgeError::ArithmeticOverflow)?;
        }
        require!(approved >= ctx.accounts.config.threshold, BridgeError::InsufficientQuorum);

        let bump = ctx.bumps.vault_authority;
        let seeds: &[&[u8]] = &[b"vault-authority", &[bump]];
        let signer_seeds = &[seeds];
        let cpi_accounts = Transfer {
            from: ctx.accounts.vault.to_account_info(),
            to: ctx.accounts.recipient.to_account_info(),
            authority: ctx.accounts.vault_authority.to_account_info(),
        };
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                cpi_accounts,
                signer_seeds,
            ),
            amount,
        )?;

        ctx.accounts.replay.transfer_id = transfer_id;
        ctx.accounts.replay.bump = ctx.bumps.replay;
        emit!(TransferReleased {
            transfer_id,
            source_chain_id,
            source_bridge,
            mint: ctx.accounts.mint.key(),
            recipient: ctx.accounts.recipient.key(),
            amount,
            nonce,
        });
        Ok(())
    }
}

fn validate_validator_set(validators: &[Pubkey; VALIDATOR_COUNT], threshold: u8) -> Result<()> {
    require!(threshold > 0 && threshold as usize <= VALIDATOR_COUNT, BridgeError::InvalidThreshold);
    for i in 0..VALIDATOR_COUNT {
        require!(validators[i] != Pubkey::default(), BridgeError::InvalidValidator);
        for j in (i + 1)..VALIDATOR_COUNT {
            require!(validators[i] != validators[j], BridgeError::DuplicateValidator);
        }
    }
    Ok(())
}

fn transfer_digest(
    source_chain: u64,
    source_bridge: &Pubkey,
    destination_chain: u64,
    destination_bridge: &[u8],
    source_token: &[u8],
    destination_token: &[u8],
    recipient: &[u8],
    amount: u64,
    nonce: u64,
) -> [u8; 32] {
    let mut amount_bytes = [0u8; 32];
    amount_bytes[24..].copy_from_slice(&amount.to_be_bytes());
    let digest = anchor_lang::solana_program::hash::hashv(&[
        b"KUBOFUN_NATIVE_BRIDGE_V1",
        &source_chain.to_be_bytes(),
        source_bridge.as_ref(),
        &destination_chain.to_be_bytes(),
        destination_bridge,
        source_token,
        destination_token,
        recipient,
        &amount_bytes,
        &nonce.to_be_bytes(),
    ]);
    digest.to_bytes()
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = CONFIG_SPACE, seeds = [b"bridge-config"], bump)]
    pub config: Account<'info, BridgeConfig>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminConfig<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [b"bridge-config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, BridgeConfig>,
}

#[derive(Accounts)]
pub struct RegisterAsset<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"bridge-config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, BridgeConfig>,
    pub mint: Account<'info, Mint>,
    #[account(init, payer = authority, space = ASSET_SPACE, seeds = [b"asset", mint.key().as_ref()], bump)]
    pub asset: Account<'info, AssetConfig>,
    /// CHECK: PDA used only as SPL Token vault authority.
    #[account(seeds = [b"vault-authority"], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        seeds = [b"vault", mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = vault_authority
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(source_chain_id: u64, source_token: [u8; 32])]
pub struct RegisterRemoteAsset<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"bridge-config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, BridgeConfig>,
    pub mint: Account<'info, Mint>,
    #[account(init, payer = authority, space = REMOTE_ASSET_SPACE, seeds = [b"remote-asset".as_ref(), &source_chain_id.to_le_bytes()[..], &source_token[..]], bump)]
    pub remote_asset: Account<'info, RemoteAssetConfig>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct SetAssetEnabled<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [b"bridge-config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, BridgeConfig>,
    pub mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"asset", mint.key().as_ref()], bump = asset.bump, has_one = mint)]
    pub asset: Account<'info, AssetConfig>,
}

#[derive(Accounts)]
pub struct Lock<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [b"bridge-config"], bump = config.bump)]
    pub config: Account<'info, BridgeConfig>,
    pub mint: Account<'info, Mint>,
    #[account(seeds = [b"asset", mint.key().as_ref()], bump = asset.bump, has_one = mint)]
    pub asset: Account<'info, AssetConfig>,
    #[account(mut, token::mint = mint, token::authority = user)]
    pub user_token_account: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"vault", mint.key().as_ref()], bump, token::mint = mint, token::authority = vault_authority)]
    pub vault: Account<'info, TokenAccount>,
    /// CHECK: PDA used only as SPL Token vault authority.
    #[account(seeds = [b"vault-authority"], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(source_chain_id: u64, source_bridge: [u8; 32], source_token: [u8; 32], amount: u64, nonce: u64)]
pub struct Release<'info> {
    #[account(seeds = [b"bridge-config"], bump = config.bump)]
    pub config: Account<'info, BridgeConfig>,
    pub mint: Account<'info, Mint>,
    #[account(seeds = [b"asset", mint.key().as_ref()], bump = asset.bump, has_one = mint)]
    pub asset: Account<'info, AssetConfig>,
    #[account(
        seeds = [b"remote-asset", &source_chain_id.to_le_bytes(), &source_token],
        bump = remote_asset.bump,
        constraint = remote_asset.source_chain_id == source_chain_id,
        constraint = remote_asset.source_token == source_token,
        constraint = remote_asset.local_mint == mint.key()
    )]
    pub remote_asset: Account<'info, RemoteAssetConfig>,
    /// CHECK: PDA used only as SPL Token vault authority.
    #[account(seeds = [b"vault-authority"], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"vault", mint.key().as_ref()], bump, token::mint = mint, token::authority = vault_authority)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = mint)]
    pub recipient: Account<'info, TokenAccount>,
    #[account(
        init,
        payer = payer,
        space = REPLAY_SPACE,
        seeds = [
            b"processed".as_ref(),
            &transfer_digest(
                PROTOCOL_VERSION,
                source_chain_id,
                &Pubkey::new_from_array(source_bridge),
                1,
                crate::ID.as_ref(),
                &source_token,
                &mint.key().to_bytes(),
                recipient.key().as_ref(),
                amount,
                nonce
            )[..],
        ],
        bump
    )]
    pub replay: Account<'info, ReplayRecord>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[account]
pub struct BridgeConfig {
    pub authority: Pubkey,
    pub validators: [Pubkey; VALIDATOR_COUNT],
    pub threshold: u8,
    pub paused: bool,
    pub bump: u8,
}

#[account]
pub struct AssetConfig {
    pub mint: Pubkey,
    pub enabled: bool,
    pub bump: u8,
}

#[account]
pub struct RemoteAssetConfig { pub source_chain_id: u64, pub source_token: [u8; 32], pub local_mint: Pubkey, pub enabled: bool, pub bump: u8 }

#[account]
pub struct ReplayRecord {
    pub transfer_id: [u8; 32],
    pub bump: u8,
}

#[event]
pub struct BridgeInitialized { pub authority: Pubkey, pub threshold: u8 }
#[event]
pub struct PauseChanged { pub paused: bool, pub authority: Pubkey }
#[event]
pub struct ValidatorSetChanged { pub threshold: u8, pub validators: [Pubkey; VALIDATOR_COUNT] }
#[event]
pub struct AssetRegistrationChanged { pub mint: Pubkey, pub enabled: bool }
#[event]
pub struct RemoteAssetRegistrationChanged { pub source_chain_id: u64, pub source_token: [u8; 32], pub local_mint: Pubkey, pub enabled: bool }
#[event]
pub struct TransferLocked {
    pub transfer_id: [u8; 32],
    pub source_chain_id: u64,
    pub destination_chain_id: u64,
    pub mint: Pubkey,
    pub destination_token: [u8; 32],
    pub sender: Pubkey,
    pub destination_recipient: [u8; 32],
    pub amount: u64,
    pub nonce: u64,
    pub protocol_version: u8,
}
#[event]
pub struct TransferReleased {
    pub transfer_id: [u8; 32],
    pub source_chain_id: u64,
    pub source_bridge: [u8; 32],
    pub mint: Pubkey,
    pub recipient: Pubkey,
    pub amount: u64,
    pub nonce: u64,
}

#[error_code]
pub enum BridgeError {
    #[msg("Validator threshold is invalid.")] InvalidThreshold,
    #[msg("Validator keys cannot be the default key.")] InvalidValidator,
    #[msg("Validator keys must be unique.")] DuplicateValidator,
    #[msg("Bridge is paused.")] Paused,
    #[msg("Asset is disabled.")] AssetDisabled,
    #[msg("Amount must be greater than zero.")] InvalidAmount,
    #[msg("Destination chain or bridge is invalid.")] InvalidDestination,
    #[msg("Source chain or bridge is invalid.")] InvalidSource,
    #[msg("A validator account did not sign this transaction.")] ValidatorDidNotSign,
    #[msg("Validator is not in the configured set.")] UnknownValidator,
    #[msg("Validator accounts must be strictly sorted and unique.")] ValidatorsNotSorted,
    #[msg("Validator quorum was not met.")] InsufficientQuorum,
    #[msg("Arithmetic overflow.")] ArithmeticOverflow,
    #[msg("Remote asset mapping does not match the local mint.")] RemoteAssetMismatch,
}


#[cfg(test)]
mod protocol_v1_tests {
    use super::*;

    #[test]
    fn canonical_v1_digest_matches_shared_vector() {
        let mut source_bridge_bytes = [0u8; 32];
        source_bridge_bytes[12..].fill(0x11);
        let mut destination_bridge = [0u8; 32];
        destination_bridge[12..].fill(0x22);
        let mut source_token = [0u8; 32];
        source_token[12..].fill(0x33);
        let mut destination_token = [0u8; 32];
        destination_token[12..].fill(0x44);
        let mut recipient = [0u8; 32];
        recipient[12..].fill(0x55);

        let digest = transfer_digest(
            1,
            &Pubkey::new_from_array(source_bridge_bytes),
            8453,
            &destination_bridge,
            &source_token,
            &destination_token,
            &recipient,
            1_000_000_000_000_000_000,
            7,
        );

        assert_eq!(digest, [
            0x6d, 0x71, 0x50, 0x60, 0x25, 0xf5, 0xbd, 0xee,
            0xb6, 0x8d, 0x26, 0x4c, 0x80, 0x88, 0x10, 0x98,
            0x03, 0x18, 0xcc, 0x6b, 0x16, 0x43, 0x61, 0xcc,
            0x16, 0x5c, 0x4d, 0xe8, 0xc5, 0xc8, 0x64, 0x9f,
        ]);
    }
}
