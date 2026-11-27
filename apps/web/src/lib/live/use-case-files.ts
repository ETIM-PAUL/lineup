"use client";

import { Connection, type PublicKey } from "@solana/web3.js";
import { useEffect, useState } from "react";
import { PROGRAM_ID, SCAN_RPC } from "./config";
import { parseCaseFile, type LiveCaseFile } from "./decode";

const base = new Connection(SCAN_RPC, "confirmed");

/** CaseFile layout: 8 byte discriminator, round (32), owner (32). The owner filter finds a player's files. */
const OWNER_OFFSET = 8 + 32;
const CASE_FILE_SIZE = 135;

export function useCaseFiles(wallet: PublicKey | null) {
  const [files, setFiles] = useState<LiveCaseFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!wallet) return;
    let off = false;
    base
      .getProgramAccounts(PROGRAM_ID, { filters: [{ dataSize: CASE_FILE_SIZE }, { memcmp: { offset: OWNER_OFFSET, bytes: wallet.toBase58() } }] })
      .then((rows) => {
        if (off) return;
        setFiles(rows.map((r) => parseCaseFile(r.account.data)));
        setError(null);
      })
      .catch(() => !off && setError("Could not load your case files. Try again in a moment."));
    return () => {
      off = true;
    };
  }, [wallet]);

  return { files: wallet ? files : null, error };
}
