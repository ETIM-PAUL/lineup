#!/usr/bin/env python3
"""Generate commit/reveal test vectors with Python's hashlib (an implementation independent of
the Rust program and the TypeScript sealer). Spec: docs/phase-02 section 3.

    python3 -I generate.py > commit.json
"""
import hashlib, json, unicodedata

def sha(*parts: bytes) -> bytes:
    h = hashlib.sha256()
    for p in parts:
        h.update(p)
    return h.digest()

def fixed_salt(label: str) -> bytes:
    return hashlib.sha256(b"lineup-test-salt:" + label.encode()).digest()

CASE_ID_STR = "lineup-001"
case_id = sha(CASE_ID_STR.encode())[:16]

texts = [
    "At 10:52 p.m. the east salon lights flickered for ten seconds.",
    "Dominic's patrol log places him in the cellar vaults.",
    "Whoever took the painting wore gloves.",
    "Gala video shows Vera on stage giving her donor speech.",
    "Loans of £40,000 to Edmund and £25,000 to Dr. Wren, both unpaid.",  # non-ASCII (pound sign)
    "Julian's café receipt is stamped 10:31 p.m.",  # e-acute, NFC form
    "The canvas was lifted using a facing transfer.",
    "x" * 200,  # maximum clue length
]
assert all(unicodedata.normalize("NFC", t) == t for t in texts)

culprit = 2
culprit_salt = fixed_salt("culprit")
out = {
    "spec": "docs/phase-02 section 3",
    "case_id_str": CASE_ID_STR,
    "case_id_hex": case_id.hex(),
    "culprit": {
        "culprit_id": culprit,
        "salt_hex": culprit_salt.hex(),
        "commit_hex": sha(b"lineup:culprit:v1", case_id, bytes([culprit]), culprit_salt).hex(),
    },
    "clues": [],
}
for i, t in enumerate(texts):
    salt = fixed_salt(f"clue-{i}")
    out["clues"].append({
        "index": i,
        "text": t,
        "salt_hex": salt.hex(),
        "commit_hex": sha(b"lineup:clue:v1", case_id, bytes([i]), salt, t.encode("utf-8")).hex(),
    })
print(json.dumps(out, indent=2, ensure_ascii=False))
