use anchor_lang::prelude::*;

#[event]
pub struct CaseCreated {
    pub case: Pubkey,
    pub case_id: [u8; 16],
}

#[event]
pub struct ClueReleased {
    pub round: Pubkey,
    pub index: u8,
    pub text: String,
}

#[event]
pub struct CaseRevealed {
    pub round: Pubkey,
    pub case: Pubkey,
    pub culprit: u8,
    /// 0 = payouts open, 1 = solvency bound failed and the round went to refund.
    pub outcome: u8,
}

#[event]
pub struct Traded {
    pub round: Pubkey,
    pub owner: Pubkey,
    pub suspect: u8,
    /// 0 = buy, 1 = sell.
    pub side: u8,
    pub shares: u64,
    /// LMSR cost (buy) or return (sell), before the fee.
    pub amount: u64,
    pub fee: u64,
}
