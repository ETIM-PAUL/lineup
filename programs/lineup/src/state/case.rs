use crate::constants::*;
use anchor_lang::prelude::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum CaseStatus {
    Available,
    Assigned,
    Revealed,
}

/// One sealed case in the pool. PDA `["case", case_id]`. Commitments per docs/phase-02.
#[account]
#[derive(InitSpace)]
pub struct Case {
    pub case_id: [u8; 16],
    pub status: CaseStatus,
    /// sha256("lineup:culprit:v1" || case_id || culprit_id || salt)
    pub culprit_commit: [u8; 32],
    /// sha256("lineup:clue:v1" || case_id || i || salt_i || text)
    pub clue_commits: [[u8; 32]; CLUE_COUNT],
    /// `NO_WINNER` until revealed.
    pub revealed_culprit: u8,
    /// Round this case is assigned to (default pubkey while Available).
    pub round: Pubkey,
    pub created_at: i64,
    pub bump: u8,
}
