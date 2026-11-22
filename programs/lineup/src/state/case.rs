use crate::commit::{verify_culprit, Hash32};
use crate::constants::*;
use crate::error::LineupError;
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

impl Case {
    /// All nine commitments must be non-zero and pairwise different (catches copy and paste mistakes
    /// and an all-zero placeholder being sealed by accident).
    pub fn commits_valid(culprit_commit: &Hash32, clue_commits: &[Hash32; CLUE_COUNT]) -> bool {
        let mut all: Vec<Hash32> = vec![*culprit_commit];
        all.extend_from_slice(clue_commits);
        if all.contains(&[0u8; 32]) {
            return false;
        }
        all.sort();
        all.windows(2).all(|w| w[0] != w[1])
    }

    /// Available -> Assigned, binding the case to one round. A case is played once.
    pub fn assign(&mut self, round: Pubkey) -> std::result::Result<(), LineupError> {
        if self.status != CaseStatus::Available {
            return Err(LineupError::InvalidState);
        }
        self.status = CaseStatus::Assigned;
        self.round = round;
        Ok(())
    }

    /// Checks a reveal against the sealed hash. Does not change state.
    pub fn check_reveal(
        &self,
        culprit: u8,
        salt: &[u8; 32],
    ) -> std::result::Result<(), LineupError> {
        if (culprit as usize) >= NUM_SUSPECTS {
            return Err(LineupError::BadCulprit);
        }
        match self.status {
            CaseStatus::Revealed => return Err(LineupError::CaseAlreadyRevealed),
            CaseStatus::Available => return Err(LineupError::InvalidState),
            CaseStatus::Assigned => {}
        }
        if !verify_culprit(&self.culprit_commit, &self.case_id, culprit, salt) {
            return Err(LineupError::HashMismatch);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commit::culprit_commit;

    const ID: [u8; 16] = [9; 16];
    const SALT: [u8; 32] = [4; 32];

    fn case(status: CaseStatus) -> Case {
        Case {
            case_id: ID,
            status,
            culprit_commit: culprit_commit(&ID, 2, &SALT),
            clue_commits: [[1; 32]; CLUE_COUNT],
            revealed_culprit: NO_WINNER,
            round: Pubkey::default(),
            created_at: 0,
            bump: 0,
        }
    }

    #[test]
    fn a_case_is_assigned_once() {
        let mut c = case(CaseStatus::Available);
        let r = Pubkey::new_unique();
        assert_eq!(c.assign(r), Ok(()));
        assert_eq!((c.status, c.round), (CaseStatus::Assigned, r));
        assert_eq!(
            c.assign(Pubkey::new_unique()),
            Err(LineupError::InvalidState)
        );
        assert_eq!(c.round, r);
        assert_eq!(
            case(CaseStatus::Revealed).assign(r),
            Err(LineupError::InvalidState)
        );
    }

    #[test]
    fn right_culprit_and_salt_pass_only_when_assigned() {
        assert_eq!(case(CaseStatus::Assigned).check_reveal(2, &SALT), Ok(()));
        assert_eq!(
            case(CaseStatus::Available).check_reveal(2, &SALT),
            Err(LineupError::InvalidState)
        );
        assert_eq!(
            case(CaseStatus::Revealed).check_reveal(2, &SALT),
            Err(LineupError::CaseAlreadyRevealed)
        );
    }

    #[test]
    fn wrong_culprit_wrong_salt_and_out_of_range_are_rejected() {
        let c = case(CaseStatus::Assigned);
        for wrong in [0u8, 1, 3] {
            assert_eq!(c.check_reveal(wrong, &SALT), Err(LineupError::HashMismatch));
        }
        let mut bad = SALT;
        bad[0] ^= 1;
        assert_eq!(c.check_reveal(2, &bad), Err(LineupError::HashMismatch));
        assert_eq!(c.check_reveal(4, &SALT), Err(LineupError::BadCulprit));
        assert_eq!(c.check_reveal(255, &SALT), Err(LineupError::BadCulprit));
    }

    #[test]
    fn commitments_must_be_non_zero_and_distinct() {
        let mut clues = [[0u8; 32]; CLUE_COUNT];
        for (i, c) in clues.iter_mut().enumerate() {
            c[0] = i as u8 + 1;
        }
        let culprit = [200u8; 32];
        assert!(Case::commits_valid(&culprit, &clues));
        assert!(
            !Case::commits_valid(&[0u8; 32], &clues),
            "zero culprit hash"
        );
        let mut z = clues;
        z[3] = [0u8; 32];
        assert!(!Case::commits_valid(&culprit, &z), "zero clue hash");
        let mut d = clues;
        d[5] = d[2];
        assert!(!Case::commits_valid(&culprit, &d), "duplicate clue hash");
        let mut c = clues;
        c[0] = culprit;
        assert!(
            !Case::commits_valid(&culprit, &c),
            "clue equals culprit hash"
        );
    }
}
