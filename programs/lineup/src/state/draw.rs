use crate::constants::*;
use crate::error::LineupError;
use anchor_lang::prelude::*;
use solana_sha256_hasher::hashv;

/// The sealed cases still waiting to be played. PDA `["pool"]`. Cases join at `create_case`
/// and leave when a draw picks them, so one case can never be drawn for two rounds.
#[account]
#[derive(InitSpace)]
pub struct CasePool {
    #[max_len(POOL_MAX)]
    pub ids: Vec<[u8; 16]>,
    pub bump: u8,
}

impl CasePool {
    pub fn add(&mut self, id: [u8; 16]) -> std::result::Result<(), LineupError> {
        if self.ids.len() >= POOL_MAX {
            return Err(LineupError::PoolFull);
        }
        if self.ids.contains(&id) {
            return Err(LineupError::InvalidState);
        }
        self.ids.push(id);
        Ok(())
    }

    /// Removes and returns the case chosen by `seed`. The pool shrinks by one.
    pub fn take(&mut self, seed: &[u8; 32]) -> std::result::Result<[u8; 16], LineupError> {
        let i = pick_index(seed, self.ids.len()).ok_or(LineupError::PoolEmpty)?;
        Ok(self.ids.swap_remove(i))
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum DrawState {
    Requested,
    Drawn,
}

/// What the VRF decided for one round. PDA `["draw", round]`. Stays on Solana.
#[account]
#[derive(InitSpace)]
pub struct Draw {
    pub round: Pubkey,
    pub state: DrawState,
    /// The case the VRF picked. All zero until Drawn.
    pub case_id: [u8; 16],
    /// Display order of the suspects: `order[slot] = suspect id`. Ids never change, only where the card shows.
    pub order: [u8; NUM_SUSPECTS],
    pub requested_at: i64,
    pub bump: u8,
}

pub const IDENTITY_ORDER: [u8; NUM_SUSPECTS] = [0, 1, 2, 3];

impl Draw {
    pub fn request(&mut self, round: Pubkey, now: i64, bump: u8) {
        self.round = round;
        self.state = DrawState::Requested;
        self.case_id = [0; 16];
        self.order = IDENTITY_ORDER;
        self.requested_at = now;
        self.bump = bump;
    }

    /// Requested -> Drawn. Applied once: a second callback is rejected.
    pub fn apply(
        &mut self,
        case_id: [u8; 16],
        order: [u8; NUM_SUSPECTS],
    ) -> std::result::Result<(), LineupError> {
        if self.state != DrawState::Requested {
            return Err(LineupError::InvalidState);
        }
        self.state = DrawState::Drawn;
        self.case_id = case_id;
        self.order = order;
        Ok(())
    }
}

fn to_words(h: [u8; 32]) -> [u64; 4] {
    std::array::from_fn(|i| u64::from_le_bytes(h[i * 8..i * 8 + 8].try_into().unwrap()))
}

fn words(domain: &[u8], seed: &[u8; 32]) -> [u64; 4] {
    to_words(hashv(&[domain, seed]).to_bytes())
}

/// Uniform index in `0..n` from 256 bits of randomness, with no modulo bias: a 64-bit word is
/// accepted only if it falls inside the largest multiple of `n`. The chance that all four words are
/// rejected is below 2^-250 for n <= 64, and the fallback is then biased by less than 2^-58.
fn uniform(w: &[u64; 4], n: u64) -> u64 {
    let zone = u64::MAX - (u64::MAX % n + 1) % n;
    for &x in w {
        if x <= zone {
            return x % n;
        }
    }
    w[3] % n
}

/// Which pool slot the seed selects. `None` for an empty pool.
pub fn pick_index(seed: &[u8; 32], len: usize) -> Option<usize> {
    if len == 0 {
        return None;
    }
    Some(uniform(&words(b"lineup:draw:v1", seed), len as u64) as usize)
}

/// Fisher-Yates over the suspect ids. A different domain than the case pick, so the two are independent.
pub fn shuffle_order(seed: &[u8; 32]) -> [u8; NUM_SUSPECTS] {
    let mut order = IDENTITY_ORDER;
    let mut h = hashv(&[b"lineup:order:v1".as_slice(), seed]).to_bytes();
    for i in (1..NUM_SUSPECTS).rev() {
        // One fresh hash per step keeps every step unbiased.
        h = hashv(&[h.as_slice(), &[i as u8]]).to_bytes();
        let j = uniform(&to_words(h), (i + 1) as u64) as usize;
        order.swap(i, j);
    }
    order
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(n: u32) -> [u8; 32] {
        let mut s = [0u8; 32];
        s[..4].copy_from_slice(&n.to_le_bytes());
        s
    }

    fn pool(n: u8) -> CasePool {
        CasePool {
            ids: (0..n).map(|i| [i + 1; 16]).collect(),
            bump: 0,
        }
    }

    #[test]
    fn the_same_seed_always_gives_the_same_draw() {
        let s = seed(7);
        assert_eq!(pick_index(&s, 20), pick_index(&s, 20));
        assert_eq!(shuffle_order(&s), shuffle_order(&s));
        assert_ne!(shuffle_order(&seed(1)), shuffle_order(&seed(2)));
    }

    #[test]
    fn every_shuffle_is_a_permutation_and_all_24_appear_about_equally() {
        let mut counts = std::collections::HashMap::new();
        let n = 24_000u32;
        for i in 0..n {
            let o = shuffle_order(&seed(i));
            let mut sorted = o;
            sorted.sort();
            assert_eq!(sorted, [0, 1, 2, 3], "not a permutation: {o:?}");
            *counts.entry(o).or_insert(0u32) += 1;
        }
        assert_eq!(counts.len(), 24);
        // Expected 1000 each; 5 sigma is about 155.
        for (o, c) in counts {
            assert!((820..=1180).contains(&c), "{o:?} appeared {c} times");
        }
    }

    #[test]
    fn the_case_pick_is_in_range_and_roughly_uniform() {
        for len in [1usize, 2, 3, 7, 20, 64] {
            let mut hits = vec![0u32; len];
            for i in 0..(len as u32 * 400) {
                hits[pick_index(&seed(i), len).unwrap()] += 1;
            }
            assert!(hits.iter().all(|&h| h > 250 && h < 560), "{len}: {hits:?}");
        }
        assert_eq!(pick_index(&seed(1), 0), None);
    }

    #[test]
    fn uniform_has_no_modulo_bias_at_the_edge() {
        // For n = 3, 2^64 mod 3 = 1, so exactly one word value must be rejected.
        let w = [u64::MAX, 5, 0, 0];
        assert_eq!(uniform(&w, 3), 5 % 3);
        assert_eq!(uniform(&[u64::MAX - 1, 0, 0, 0], 3), (u64::MAX - 1) % 3);
        // n = 4 divides 2^64, so nothing is rejected.
        assert_eq!(uniform(&[u64::MAX, 0, 0, 0], 4), 3);
    }

    #[test]
    fn taking_removes_the_case_so_it_cannot_be_drawn_again() {
        let mut p = pool(5);
        let mut seen = vec![];
        for i in 0..5 {
            let id = p.take(&seed(i)).unwrap();
            assert!(!seen.contains(&id));
            seen.push(id);
        }
        assert_eq!(p.take(&seed(9)), Err(LineupError::PoolEmpty));
    }

    #[test]
    fn the_pool_has_a_cap_and_refuses_duplicates() {
        let mut p = CasePool {
            ids: vec![],
            bump: 0,
        };
        for i in 0..POOL_MAX {
            let mut id = [0u8; 16];
            id[0] = i as u8;
            id[1] = 1;
            assert_eq!(p.add(id), Ok(()));
        }
        assert_eq!(p.add([200; 16]), Err(LineupError::PoolFull));
        let mut q = pool(1);
        assert_eq!(q.add([1; 16]), Err(LineupError::InvalidState));
    }

    #[test]
    fn a_draw_is_applied_once() {
        let mut d = Draw {
            round: Pubkey::default(),
            state: DrawState::Requested,
            case_id: [0; 16],
            order: IDENTITY_ORDER,
            requested_at: 0,
            bump: 0,
        };
        assert_eq!(d.apply([3; 16], [2, 0, 3, 1]), Ok(()));
        assert_eq!((d.case_id, d.order), ([3; 16], [2, 0, 3, 1]));
        assert_eq!(
            d.apply([4; 16], IDENTITY_ORDER),
            Err(LineupError::InvalidState)
        );
        assert_eq!(d.case_id, [3; 16]);
    }
}
