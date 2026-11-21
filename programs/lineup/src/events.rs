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
