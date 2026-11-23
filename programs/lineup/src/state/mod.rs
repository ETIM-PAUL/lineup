//! Account layouts from docs/phase-04. Sizes include the 8-byte discriminator and are pinned in tests.

mod bond;
mod case;
mod case_file;
mod config;
mod draw;
mod market;
mod position;
mod receipt;
mod round;

pub use bond::*;
pub use case::*;
pub use case_file::*;
pub use config::*;
pub use draw::*;
pub use market::*;
pub use position::*;
pub use receipt::*;
pub use round::*;

#[cfg(test)]
mod settlement_tests;

#[cfg(test)]
mod size_tests {
    use super::*;
    use anchor_lang::prelude::*;

    fn total<T: Discriminator + Space>() -> usize {
        T::DISCRIMINATOR.len() + T::INIT_SPACE
    }

    /// If one of these fails, update docs/phase-04 section 4 and `packages/shared/src/accounts.ts`.
    #[test]
    fn account_sizes_match_the_design_doc() {
        assert_eq!(total::<Config>(), 204);
        assert_eq!(total::<Case>(), 355);
        assert_eq!(total::<Round>(), 193);
        assert_eq!(total::<Market>(), 2029);
        assert_eq!(total::<Position>(), 171);
        assert_eq!(total::<Receipt>(), 82);
        assert_eq!(total::<Deny>(), 41);
        assert_eq!(total::<Draw>(), 70);
        assert_eq!(total::<CasePool>(), 1037);
        assert_eq!(total::<CollectionInfo>(), 141);
        assert_eq!(total::<CaseFile>(), 135);
    }
}
