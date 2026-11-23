use crate::constants::NUM_SUSPECTS;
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

#[event]
pub struct RoundFinalized {
    pub round: Pubkey,
    pub final_q: [u64; 4],
    pub collected: u64,
    pub fees: u64,
}

#[event]
pub struct Claimed {
    pub round: Pubkey,
    pub owner: Pubkey,
    pub payout: u64,
    /// What the player put in, so an indexer can compute profit from this event alone.
    pub deposit: u64,
    /// Shares of the culprit held at close. Greater than zero means the player solved the case.
    pub culprit_shares: u64,
}

#[event]
pub struct Joined {
    pub round: Pubkey,
    pub owner: Pubkey,
    pub deposit: u64,
}

#[event]
pub struct RefundOpened {
    pub round: Pubkey,
    pub claim_deadline: i64,
}

#[event]
pub struct Refunded {
    pub round: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
    /// Extra paid from the operator's bond because the round was never revealed.
    pub bonus: u64,
}

#[event]
pub struct FeesCollected {
    pub round: Pubkey,
    pub amount: u64,
}

#[event]
pub struct Swept {
    pub round: Pubkey,
    pub amount: u64,
}

#[event]
pub struct RoundOpened {
    pub round: Pubkey,
    pub case: Pubkey,
    pub market: Pubkey,
}

#[event]
pub struct MarketClosed {
    pub round: Pubkey,
    pub q: [u64; NUM_SUSPECTS],
    pub collected: u64,
    pub fees: u64,
    pub trades: u32,
}

#[event]
pub struct CaseDrawRequested {
    pub round: Pubkey,
}

#[event]
pub struct CaseDrawn {
    pub round: Pubkey,
    pub case_id: [u8; 16],
    pub order: [u8; NUM_SUSPECTS],
}

#[event]
pub struct CaseFileMinted {
    pub round: Pubkey,
    pub owner: Pubkey,
    pub asset: Pubkey,
    pub variant: u8,
    pub entry_micro: u64,
    pub profit_micro: i64,
}
