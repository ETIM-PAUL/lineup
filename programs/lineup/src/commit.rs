//! Commit-reveal hashes (spec: docs/phase-02 section 3).
//!
//! ```text
//! case_id        = sha256(utf8(case_id_string))[0..16]
//! culprit_commit = sha256("lineup:culprit:v1" || case_id || culprit_id (u8) || salt (32B))
//! clue_commit(i) = sha256("lineup:clue:v1"    || case_id || i (u8) || salt_i (32B) || text (utf8 bytes))
//! ```
//!
//! The domain tags stop a hash made for one purpose being replayed for another. Each commitment has
//! its own random salt, so short guessable clue texts cannot be brute-forced before release.
//! The program hashes the exact bytes it is given: the backend must seal and release the same
//! NFC-normalised UTF-8 bytes, and any other byte sequence fails verification.

use solana_sha256_hasher::hashv;

pub const CULPRIT_TAG: &[u8] = b"lineup:culprit:v1";
pub const CLUE_TAG: &[u8] = b"lineup:clue:v1";

pub type Hash32 = [u8; 32];

/// Onchain case id from the human case id string, e.g. `"lineup-001"`.
pub fn case_id_from_str(case_id: &str) -> [u8; 16] {
    let h = hashv(&[case_id.as_bytes()]).to_bytes();
    let mut out = [0u8; 16];
    out.copy_from_slice(&h[..16]);
    out
}

pub fn culprit_commit(case_id: &[u8; 16], culprit: u8, salt: &[u8; 32]) -> Hash32 {
    hashv(&[CULPRIT_TAG, case_id, &[culprit], salt]).to_bytes()
}

pub fn clue_commit(case_id: &[u8; 16], index: u8, salt: &[u8; 32], text: &[u8]) -> Hash32 {
    hashv(&[CLUE_TAG, case_id, &[index], salt, text]).to_bytes()
}

pub fn verify_culprit(commit: &Hash32, case_id: &[u8; 16], culprit: u8, salt: &[u8; 32]) -> bool {
    &culprit_commit(case_id, culprit, salt) == commit
}

pub fn verify_clue(
    commit: &Hash32,
    case_id: &[u8; 16],
    index: u8,
    salt: &[u8; 32],
    text: &[u8],
) -> bool {
    &clue_commit(case_id, index, salt, text) == commit
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    const VECTORS: &str = include_str!("../../../packages/shared/test-vectors/commit.json");

    fn h32(v: &Value) -> [u8; 32] {
        hex::decode(v.as_str().unwrap())
            .unwrap()
            .try_into()
            .unwrap()
    }

    fn vectors() -> Value {
        serde_json::from_str(VECTORS).unwrap()
    }

    fn case_id(v: &Value) -> [u8; 16] {
        hex::decode(v["case_id_hex"].as_str().unwrap())
            .unwrap()
            .try_into()
            .unwrap()
    }

    #[test]
    fn matches_the_python_reference_vectors() {
        let v = vectors();
        let id = case_id(&v);
        assert_eq!(case_id_from_str(v["case_id_str"].as_str().unwrap()), id);

        let c = &v["culprit"];
        let salt = h32(&c["salt_hex"]);
        let want = h32(&c["commit_hex"]);
        assert_eq!(
            culprit_commit(&id, c["culprit_id"].as_u64().unwrap() as u8, &salt),
            want
        );

        let clues = v["clues"].as_array().unwrap();
        assert_eq!(clues.len(), 8);
        for cl in clues {
            let i = cl["index"].as_u64().unwrap() as u8;
            let text = cl["text"].as_str().unwrap().as_bytes();
            assert_eq!(
                clue_commit(&id, i, &h32(&cl["salt_hex"]), text),
                h32(&cl["commit_hex"]),
                "clue {i}"
            );
        }
    }

    #[test]
    fn a_wrong_culprit_is_rejected() {
        let v = vectors();
        let (id, salt, commit) = (
            case_id(&v),
            h32(&v["culprit"]["salt_hex"]),
            h32(&v["culprit"]["commit_hex"]),
        );
        assert!(verify_culprit(&commit, &id, 2, &salt));
        for wrong in [0u8, 1, 3, 4, 255] {
            assert!(
                !verify_culprit(&commit, &id, wrong, &salt),
                "culprit {wrong}"
            );
        }
    }

    #[test]
    fn a_wrong_salt_is_rejected() {
        let v = vectors();
        let (id, salt, commit) = (
            case_id(&v),
            h32(&v["culprit"]["salt_hex"]),
            h32(&v["culprit"]["commit_hex"]),
        );
        for byte in [0usize, 15, 31] {
            let mut bad = salt;
            bad[byte] ^= 1; // a single flipped bit
            assert!(!verify_culprit(&commit, &id, 2, &bad), "salt byte {byte}");
        }
        assert!(!verify_culprit(&commit, &id, 2, &[0u8; 32]));
    }

    #[test]
    fn an_edited_clue_is_rejected() {
        let v = vectors();
        let id = case_id(&v);
        for cl in v["clues"].as_array().unwrap() {
            let i = cl["index"].as_u64().unwrap() as u8;
            let (salt, commit) = (h32(&cl["salt_hex"]), h32(&cl["commit_hex"]));
            let text = cl["text"].as_str().unwrap();
            assert!(verify_clue(&commit, &id, i, &salt, text.as_bytes()));
            // trailing space, changed letter, truncation, different case, empty
            let mut edits = vec![
                format!("{text} "),
                text[..text.len() - 1].to_string(),
                text.to_uppercase(),
                String::new(),
            ];
            let mut flipped = text.as_bytes().to_vec();
            flipped[0] ^= 0x01;
            edits.push(String::from_utf8_lossy(&flipped).into_owned());
            for e in edits {
                if e != text {
                    assert!(
                        !verify_clue(&commit, &id, i, &salt, e.as_bytes()),
                        "clue {i} edit {e:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn a_clue_cannot_be_moved_to_another_slot_case_or_salt() {
        let v = vectors();
        let id = case_id(&v);
        let clues = v["clues"].as_array().unwrap();
        let (c0, c1) = (&clues[0], &clues[1]);
        let (salt0, commit0) = (h32(&c0["salt_hex"]), h32(&c0["commit_hex"]));
        let text0 = c0["text"].as_str().unwrap().as_bytes();
        assert!(
            !verify_clue(&commit0, &id, 1, &salt0, text0),
            "same text, wrong index"
        );
        assert!(
            !verify_clue(&commit0, &[7u8; 16], 0, &salt0, text0),
            "wrong case"
        );
        assert!(
            !verify_clue(&commit0, &id, 0, &h32(&c1["salt_hex"]), text0),
            "wrong salt"
        );
        let t1 = c1["text"].as_str().unwrap().as_bytes();
        assert!(
            !verify_clue(&commit0, &id, 0, &salt0, t1),
            "another clue's text"
        );
    }

    #[test]
    fn domain_tags_stop_cross_purpose_replay() {
        // A culprit commitment can never verify as a clue, even with matching fields.
        let id = [1u8; 16];
        let salt = [2u8; 32];
        let as_culprit = culprit_commit(&id, 2, &salt);
        assert!(!verify_clue(&as_culprit, &id, 2, &salt, b""));
        assert_ne!(
            culprit_commit(&id, 2, &salt),
            clue_commit(&id, 2, &salt, b"")
        );
    }

    #[test]
    fn all_nine_commitments_in_the_vectors_are_distinct() {
        let v = vectors();
        let mut all = vec![h32(&v["culprit"]["commit_hex"])];
        all.extend(
            v["clues"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| h32(&c["commit_hex"])),
        );
        let mut dedup = all.clone();
        dedup.sort();
        dedup.dedup();
        assert_eq!(dedup.len(), 9);
    }
}
