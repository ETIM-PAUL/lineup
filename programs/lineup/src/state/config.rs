use anchor_lang::prelude::*;

/// Admin, treasury and the phase 1 parameters. Singleton PDA `["config"]`.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// USDC token account that receives fees and swept leftovers.
    pub treasury: Pubkey,
    pub usdc_mint: Pubkey,
    /// The only validator a Market or Position may be delegated to.
    pub er_validator: Pubkey,
    pub next_round_id: u64,
    /// LMSR liquidity `b`, in USDC base units (100e6).
    pub b_usdc: u64,
    pub fee_bps: u16,
    /// Trade limits in share base units (6 decimals).
    pub min_trade: u64,
    pub max_trade: u64,
    pub min_deposit: u64,
    pub max_deposit: u64,
    pub clue_pause_secs: u16,
    pub clue_interval_secs: u16,
    pub round_len_secs: u32,
    pub reveal_timeout_secs: u32,
    pub claim_window_secs: u32,
    pub paused: bool,
    pub bump: u8,
}

/// Marker for a barred wallet. PDA `["deny", wallet]`; existence is the flag.
#[account]
#[derive(InitSpace)]
pub struct Deny {
    pub wallet: Pubkey,
    pub bump: u8,
}
