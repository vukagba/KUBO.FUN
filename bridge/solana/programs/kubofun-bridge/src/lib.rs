use anchor_lang::prelude::*;

// Replace this development placeholder with a freshly generated program ID before
// building a deployable artifact. Never deploy with an unreviewed program ID.
declare_id!("Fg6PaFpoGXkYsidMpWxTWqkZ3qYj9Qxk3Zg7qW9xQx");

const VALIDATOR_COUNT: usize = 7;
const CONFIG_SPACE: usize = 8 + 32 + (32 * VALIDATOR_COUNT) + 1 + 1 + 1;

#[program]
pub mod kubofun_bridge {
    use super::*;

    pub fn initialize(
        ctx: Context<Initialize>,
        validators: [Pubkey; VALIDATOR_COUNT],
        threshold: u8,
    ) -> Result<()> {
        require!(threshold > 0 && threshold <= VALIDATOR_COUNT as u8, BridgeError::InvalidThreshold);
        require!(validators.iter().all(|key| *key != Pubkey::default()), BridgeError::InvalidValidator);
        for i in 0..VALIDATOR_COUNT {
            for j in (i + 1)..VALIDATOR_COUNT {
                require!(validators[i] != validators[j], BridgeError::DuplicateValidator);
            }
        }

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

#[account]
pub struct BridgeConfig {
    pub authority: Pubkey,
    pub validators: [Pubkey; VALIDATOR_COUNT],
    pub threshold: u8,
    pub paused: bool,
    pub bump: u8,
}

#[event]
pub struct BridgeInitialized {
    pub authority: Pubkey,
    pub threshold: u8,
}

#[event]
pub struct PauseChanged {
    pub paused: bool,
    pub authority: Pubkey,
}

#[error_code]
pub enum BridgeError {
    #[msg("Validator threshold must be between 1 and 7.")]
    InvalidThreshold,
    #[msg("Validator keys cannot be the default public key.")]
    InvalidValidator,
    #[msg("Validator keys must be unique.")]
    DuplicateValidator,
}

// IMPORTANT: This initial program only establishes the configuration and pause
// controls. It deliberately contains no deposit, withdrawal, mint, burn, or
// cross-chain release instruction yet. Funds cannot be bridged with this scaffold.