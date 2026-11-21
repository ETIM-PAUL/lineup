use anchor_lang::prelude::*;

/// What a player deposited, kept on Solana so refunds never depend on the ER.
/// PDA `["receipt", round, owner]`. `settled` flips once, in `claim` or `refund`.
#[account]
#[derive(InitSpace)]
pub struct Receipt {
    pub round: Pubkey,
    pub owner: Pubkey,
    pub deposited: u64,
    pub settled: bool,
    pub bump: u8,
}
