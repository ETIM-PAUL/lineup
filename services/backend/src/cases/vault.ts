/**
 * Encrypted store for what must stay secret until it is due: each clue's text and salt, the culprit and
 * its salt, and the solution write-up.
 *
 * - AES-256-GCM, one key per case derived from the master key with HKDF (info = case id).
 * - Every item has its own random nonce, and its associated data names the case and the item, so a
 *   ciphertext cannot be moved to another clue or another case: it fails to decrypt.
 * - The file holds no plaintext at all, not even the clue lengths beyond what the ciphertext length leaks.
 *
 * The master key is the real secret. It comes from CASE_VAULT_KEY (64 hex chars) and is never written to disk by
 * this code. Losing it loses the cases; leaking it reveals every case that is not yet played.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface CaseSecrets {
  culprit: number;
  culpritSalt: Uint8Array;
  clues: { text: string; salt: Uint8Array }[];
  /** Published at reveal so players can see why the answer is right. */
  solution: { explanation: string; clueNotes: string[]; attributes: unknown };
}

interface Enc {
  n: string;
  c: string;
}
interface VaultFile {
  v: 1;
  case_id: string;
  items: Record<string, Enc>;
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const un = (s: string) => Buffer.from(s, 'base64');

export function parseKey(hex: string | undefined): Buffer {
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('CASE_VAULT_KEY must be 64 hex characters (32 bytes)');
  return Buffer.from(hex, 'hex');
}

export class Vault {
  private readonly master: Buffer;
  constructor(
    private readonly dir: string,
    masterKey: Buffer,
  ) {
    if (masterKey.length !== 32) throw new Error('vault key must be 32 bytes');
    this.master = masterKey;
  }

  private path(caseId: string) {
    if (!/^lineup-\d{3,6}$/.test(caseId)) throw new Error('bad case id');
    return join(this.dir, `${caseId}.vault.json`);
  }
  private key(caseId: string) {
    return Buffer.from(hkdfSync('sha256', this.master, Buffer.alloc(0), `lineup:vault:v1:${caseId}`, 32));
  }
  private seal(caseId: string, item: string, plain: Buffer): Enc {
    const nonce = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key(caseId), nonce);
    c.setAAD(Buffer.from(`${caseId}|${item}`));
    const ct = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
    return { n: b64(nonce), c: b64(ct) };
  }
  private open(caseId: string, item: string, e: Enc): Buffer {
    const raw = un(e.c);
    const d = createDecipheriv('aes-256-gcm', this.key(caseId), un(e.n));
    d.setAAD(Buffer.from(`${caseId}|${item}`));
    d.setAuthTag(raw.subarray(raw.length - 16));
    try {
      return Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]);
    } catch {
      throw new Error(`vault item ${caseId}/${item} failed to decrypt (wrong key, or the file was changed)`);
    }
  }

  has(caseId: string) {
    return existsSync(this.path(caseId));
  }

  /** Writes all secrets for a case. Refuses to overwrite: re-sealing would change the commitments. */
  put(caseId: string, s: CaseSecrets): void {
    if (this.has(caseId)) throw new Error(`${caseId} is already in the vault`);
    if (s.clues.length !== 8) throw new Error('a case has 8 clues');
    const items: Record<string, Enc> = {
      culprit: this.seal(caseId, 'culprit', Buffer.concat([Buffer.of(s.culprit), s.culpritSalt])),
      solution: this.seal(caseId, 'solution', Buffer.from(JSON.stringify(s.solution))),
    };
    s.clues.forEach((c, i) => {
      items[`clue${i}`] = this.seal(caseId, `clue${i}`, Buffer.concat([Buffer.from(c.salt), Buffer.from(c.text.normalize('NFC'), 'utf8')]));
    });
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.path(caseId)}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 1, case_id: caseId, items } satisfies VaultFile), { mode: 0o600 });
    renameSync(tmp, this.path(caseId));
  }

  private file(caseId: string): VaultFile {
    if (!this.has(caseId)) throw new Error(`${caseId} is not in the vault`);
    const f = JSON.parse(readFileSync(this.path(caseId), 'utf8')) as VaultFile;
    if (f.case_id !== caseId) throw new Error('vault file names a different case');
    return f;
  }

  /** Decrypts ONE clue. Callers gate this on time; see `ReleaseSecrets`. */
  clue(caseId: string, i: number): { text: string; salt: Uint8Array } {
    if (!Number.isInteger(i) || i < 0 || i > 7) throw new Error('clue index must be 0 to 7');
    const raw = this.open(caseId, `clue${i}`, this.file(caseId).items[`clue${i}`]!);
    return { salt: raw.subarray(0, 32), text: raw.subarray(32).toString('utf8') };
  }
  culprit(caseId: string): { culprit: number; salt: Uint8Array } {
    const raw = this.open(caseId, 'culprit', this.file(caseId).items.culprit!);
    return { culprit: raw[0]!, salt: raw.subarray(1) };
  }
  solution(caseId: string): CaseSecrets['solution'] {
    return JSON.parse(this.open(caseId, 'solution', this.file(caseId).items.solution!).toString('utf8'));
  }
}
