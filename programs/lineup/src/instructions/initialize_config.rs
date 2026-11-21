use crate::constants::*;
use crate::error::LineupError;
use crate::state::Config;
use anchor_lang::prelude::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct ConfigArgs {
    pub treasury: Pubkey,
    pub usdc_mint: Pubkey,
    pub er_validator: Pubkey,
    pub b_usdc: u64,
    pub fee_bps: u16,
    pub min_trade: u64,
    pub max_trade: u64,
    pub min_deposit: u64,
    pub max_deposit: u64,
    pub clue_pause_secs: u16,
    pub clue_interval_secs: u16,
    pub round_len_secs: u32,
    pub reveal_timeout_secs: u32,
    pub claim_window_secs: u32,
}

impl ConfigArgs {
    /// Sanity rules so a typo cannot create an unplayable or unsafe game.
    pub fn validate(&self) -> std::result::Result<(), LineupError> {
        let last_clue_at = (CLUE_COUNT as u64 - 1) * self.clue_interval_secs as u64;
        let ok = self.b_usdc > 0
            && self.b_usdc <= crate::lmsr::MAX_B
            && self.fee_bps <= 1_000 // at most 10%
            && self.min_trade >= 1
            && self.min_trade <= self.max_trade
            && self.min_deposit > 0
            && self.min_deposit <= self.max_deposit
            && self.clue_interval_secs > 0
            && self.clue_pause_secs < self.clue_interval_secs
            && last_clue_at < self.round_len_secs as u64
            && self.reveal_timeout_secs > 0
            && self.claim_window_secs > 0;
        if ok {
            Ok(())
        } else {
            Err(LineupError::BadConfig)
        }
    }
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Config::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, Config>,
    pub system_program: Program<'info, System>,
}

pub fn initialize_config_handler(ctx: Context<InitializeConfig>, args: ConfigArgs) -> Result<()> {
    args.validate()?;
    let c = &mut ctx.accounts.config;
    c.admin = ctx.accounts.admin.key();
    c.treasury = args.treasury;
    c.usdc_mint = args.usdc_mint;
    c.er_validator = args.er_validator;
    c.next_round_id = 0;
    c.b_usdc = args.b_usdc;
    c.fee_bps = args.fee_bps;
    c.min_trade = args.min_trade;
    c.max_trade = args.max_trade;
    c.min_deposit = args.min_deposit;
    c.max_deposit = args.max_deposit;
    c.clue_pause_secs = args.clue_pause_secs;
    c.clue_interval_secs = args.clue_interval_secs;
    c.round_len_secs = args.round_len_secs;
    c.reveal_timeout_secs = args.reveal_timeout_secs;
    c.claim_window_secs = args.claim_window_secs;
    c.paused = false;
    c.bump = ctx.bumps.config;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn good() -> ConfigArgs {
        ConfigArgs {
            treasury: Pubkey::new_unique(),
            usdc_mint: Pubkey::new_unique(),
            er_validator: Pubkey::new_unique(),
            b_usdc: 100_000_000,
            fee_bps: 100,
            min_trade: 1_000_000,
            max_trade: 100_000_000,
            min_deposit: 1_000_000,
            max_deposit: 500_000_000,
            clue_pause_secs: 5,
            clue_interval_secs: 30,
            round_len_secs: 240,
            reveal_timeout_secs: 600,
            claim_window_secs: 604_800,
        }
    }

    #[test]
    fn the_phase_1_parameters_are_valid() {
        assert_eq!(good().validate(), Ok(()));
    }

    #[test]
    fn unsafe_or_unplayable_values_are_rejected() {
        let bad: Vec<fn(&mut ConfigArgs)> = vec![
            |a| a.b_usdc = 0,
            |a| a.b_usdc = crate::lmsr::MAX_B + 1,
            |a| a.fee_bps = 1_001,
            |a| a.min_trade = 0,
            |a| a.min_trade = a.max_trade + 1,
            |a| a.min_deposit = 0,
            |a| a.min_deposit = a.max_deposit + 1,
            |a| a.clue_interval_secs = 0,
            |a| a.clue_pause_secs = 30, // pause must be shorter than the interval
            |a| a.round_len_secs = 210, // last clue (at 210 s) must come before close
            |a| a.reveal_timeout_secs = 0,
            |a| a.claim_window_secs = 0,
        ];
        for (i, f) in bad.iter().enumerate() {
            let mut a = good();
            f(&mut a);
            assert_eq!(a.validate(), Err(LineupError::BadConfig), "case {i}");
        }
    }
}
