use anchor_lang::prelude::*;

#[error_code]
#[derive(PartialEq, Eq)]
pub enum LineupError {
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Caller is not authorised")]
    Unauthorized,
    #[msg("Program is paused")]
    Paused,
    #[msg("Action not allowed in the current round state")]
    InvalidState,
    #[msg("Trading is closed")]
    TradingClosed,
    #[msg("Trading is paused after a clue")]
    TradingPaused,
    #[msg("Trade size outside the allowed range")]
    BadTradeSize,
    #[msg("Slippage limit exceeded")]
    Slippage,
    #[msg("Not enough cash or shares")]
    InsufficientFunds,
    #[msg("Clue is not due yet or out of order")]
    ClueNotDue,
    #[msg("Preimage does not match the sealed hash")]
    HashMismatch,
    #[msg("Wallet is barred from trading")]
    Denied,
    #[msg("Deposit outside the allowed range")]
    BadDeposit,
    #[msg("Wrong ER validator")]
    WrongValidator,
    #[msg("Solvency bound violated")]
    SolvencyViolation,
    #[msg("Already settled")]
    AlreadySettled,
    #[msg("Price spread too wide")]
    SpreadTooWide,
    #[msg("Invalid configuration values")]
    BadConfig,
    #[msg("Commitments must be non-zero and all different")]
    CommitsInvalid,
    #[msg("Round does not belong to this case")]
    WrongRound,
    #[msg("Clue text must be 1 to 200 bytes")]
    ClueTextInvalid,
    #[msg("Culprit id must be 0 to 3")]
    BadCulprit,
    #[msg("Case already revealed")]
    CaseAlreadyRevealed,
    #[msg("Round start time is in the past")]
    StartInPast,
    #[msg("The claim window has closed")]
    ClaimWindowClosed,
    #[msg("The claim window is still open")]
    ClaimWindowOpen,
    #[msg("Refunds are not open yet")]
    RefundTooEarly,
    #[msg("The case pool is full")]
    PoolFull,
    #[msg("The case pool is empty")]
    PoolEmpty,
    #[msg("This is not the case the draw picked")]
    WrongCase,
    #[msg("Only a player who held the culprit can mint the case file")]
    NotAWinner,
    #[msg("This is not the game's collection")]
    WrongCollection,
    #[msg("The metadata URL is too long")]
    UriTooLong,
    #[msg("The bond does not cover another round")]
    BondTooLow,
    #[msg("That much of the bond is locked behind open rounds")]
    BondLocked,
}
