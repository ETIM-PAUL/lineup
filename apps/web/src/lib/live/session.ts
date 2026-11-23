import { Keypair } from "@solana/web3.js";

/** The ephemeral key that signs trades so the player approves once per round, not once per trade. */
export interface StoredSession {
  secret: number[];
  /** Unix seconds. After this the session token no longer works. */
  validUntil: number;
}

interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

const k = (owner: string, round: string) => `lineup:session:v1:${owner}:${round}`;

function store(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null; // private mode or blocked storage: no session, the wallet signs each trade
  }
}

export function loadSession(owner: string, round: string, now: number, s: Store | null = store()): { keypair: Keypair; validUntil: number } | null {
  if (!s) return null;
  try {
    const raw = s.getItem(k(owner, round));
    if (!raw) return null;
    const v = JSON.parse(raw) as StoredSession;
    if (!(v.validUntil > now + 5)) {
      s.removeItem(k(owner, round));
      return null;
    }
    return { keypair: Keypair.fromSecretKey(Uint8Array.from(v.secret)), validUntil: v.validUntil };
  } catch {
    return null;
  }
}

/** Makes a fresh key and remembers it. Returns null if nothing can be stored (then do not create a token). */
export function createSessionKey(owner: string, round: string, validUntil: number, s: Store | null = store()): Keypair | null {
  if (!s) return null;
  const keypair = Keypair.generate();
  try {
    s.setItem(k(owner, round), JSON.stringify({ secret: Array.from(keypair.secretKey), validUntil } satisfies StoredSession));
  } catch {
    return null;
  }
  return keypair;
}

export const forgetSession = (owner: string, round: string, s: Store | null = store()) => s?.removeItem(k(owner, round));
