#!/usr/bin/env python3
"""Validate Lineup case files (schema v1) and print the clue-by-clue elimination table.

Usage: python3 -I validate_case.py cases/lineup-001.json [...]
Only the standard library is used. Exit code is 1 if any case fails.
"""
import json, sys, unicodedata

THEMES = {"heist", "poisoning", "missing_painting", "locked_room", "sabotage", "forgery"}
KINDS = {"testimony", "physical", "record", "motive", "timeline", "context"}
MAX_CLUE_BYTES = 200


def validate(case):
    errs = []
    e = errs.append

    def need(obj, key, typ, where):
        if key not in obj:
            e(f"{where}: missing '{key}'")
            return None
        if not isinstance(obj[key], typ) or isinstance(obj[key], bool) and typ is int:
            e(f"{where}.{key}: wrong type")
            return None
        return obj[key]

    if case.get("schema_version") != 1:
        e("schema_version must be 1")
    cid = need(case, "case_id", str, "case")
    if cid and not (cid.startswith("lineup-") and cid[7:].isdigit() and 3 <= len(cid[7:]) <= 6):
        e("case_id must look like lineup-001")
    if case.get("theme") not in THEMES:
        e("theme not allowed")
    if case.get("difficulty") not in {"easy", "medium", "hard"}:
        e("difficulty not allowed")

    suspects = need(case, "suspects", list, "case") or []
    clues = need(case, "clues", list, "case") or []
    culprit = need(case, "culprit", int, "case")
    if errs:
        return errs, None

    # suspects
    if len(suspects) != 4:
        e("need exactly 4 suspects")
    ids = [s.get("id") for s in suspects]
    if sorted(ids) != [0, 1, 2, 3]:
        e("suspect ids must be 0,1,2,3")
    keys = None
    for s in suspects:
        a = s.get("attributes", {})
        if not a or not all(isinstance(v, bool) for v in a.values()):
            e(f"suspect {s.get('id')}: attributes must be non-empty booleans")
        if keys is None:
            keys = set(a)
        elif set(a) != keys:
            e(f"suspect {s.get('id')}: attribute keys differ from suspect 0")
        if len(s.get("name", "")) > 30 or len(s.get("opening_statement", "")) > 280:
            e(f"suspect {s.get('id')}: name or statement too long")
    names = [s.get("name") for s in suspects]
    if len(set(names)) != 4:
        e("suspect names must be unique")
    initials = [n[0] for n in names if n]
    if len(set(initials)) != 4:
        e("suspect names should start with different letters (readability)")
    if culprit not in ids:
        e("culprit is not a suspect id")

    # clues
    if len(clues) != 8:
        e("need exactly 8 clues")
    if [c.get("index") for c in clues] != list(range(len(clues))):
        e("clue indexes must be 0..7 in order")
    by_id = {s["id"]: s for s in suspects if "id" in s}
    cum = set(ids)
    rows, sizes, used = [], [], set()
    contexts = 0
    for c in clues:
        i = c.get("index")
        if c.get("kind") not in KINDS:
            e(f"clue {i}: bad kind")
        text = unicodedata.normalize("NFC", c.get("text", ""))
        if not (10 <= len(text.encode("utf-8")) <= MAX_CLUE_BYTES):
            e(f"clue {i}: text must be 10..{MAX_CLUE_BYTES} UTF-8 bytes (is {len(text.encode('utf-8'))})")
        rule = c.get("rule")
        if rule is None:
            fit = set(ids)
            contexts += 1
            if c.get("kind") != "context":
                e(f"clue {i}: rule is null so kind must be 'context'")
        else:
            attr, eq = rule.get("attr"), rule.get("equals")
            if keys is None or attr not in keys or not isinstance(eq, bool):
                e(f"clue {i}: rule refers to unknown attribute or non-boolean value")
                continue
            used.add(attr)
            fit = {sid for sid in ids if by_id[sid]["attributes"][attr] == eq}
            if c.get("kind") == "context":
                e(f"clue {i}: kind 'context' requires rule null")
        if culprit not in fit:
            e(f"clue {i}: culprit is not consistent with this clue")
        cum &= fit
        sizes.append(len(cum))
        rows.append((i, c.get("kind"), rule, sorted(fit), sorted(cum)))

    # puzzle rules
    if cum != {culprit}:
        e(f"final candidates {sorted(cum)} != culprit {culprit}")
    if contexts > 2:
        e("at most 2 context clues")
    if clues and clues[0].get("rule") is not None:
        e("clue 0 must be a context clue")
    if len(sizes) == 8:
        if sizes[1] < 3:
            e(f"only {sizes[1]} candidates after clue 1 (need >= 3)")
        if min(sizes[:5]) < 2:
            e("case is solved before clue 5 (need >= 2 candidates through clue 4)")
        first = sizes.index(1) if 1 in sizes else None
        if first is None or not (5 <= first <= 7):
            e(f"culprit must be isolated at clue 5, 6 or 7 (is {first})")
    unused = keys - used if keys else set()
    if unused:
        e(f"unused attributes (remove or use): {sorted(unused)}")
    notes = case.get("solution", {}).get("clue_notes", [])
    if len(notes) != 8:
        e("solution.clue_notes needs 8 entries")
    return errs, (rows, by_id)


def main(paths):
    bad = 0
    for p in paths:
        case = json.load(open(p, encoding="utf-8"))
        errs, info = validate(case)
        print(f"\n== {p}  ({case.get('title')}, {case.get('difficulty')}) ==")
        if info:
            rows, by_id = info
            nm = lambda sid: by_id[sid]["name"].split()[0] if by_id[sid]["name"].split()[0] not in ("Dr.", "Mrs.", "Lady", "Sir") else by_id[sid]["name"].split()[1]
            print(f"{'clue':<5}{'kind':<10}{'rule':<40}{'fits':<28}{'still possible'}")
            for i, kind, rule, fit, cum in rows:
                r = "(context)" if rule is None else f"{rule['attr']} = {str(rule['equals']).lower()}"
                print(f"{i:<5}{kind:<10}{r:<40}{','.join(nm(x) for x in fit):<28}{','.join(nm(x) for x in cum)} ({len(cum)})")
        if errs:
            bad += 1
            print("FAIL")
            for x in errs:
                print("  -", x)
        else:
            print("PASS")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
