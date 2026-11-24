"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { usd } from "./tones";

const API = process.env.NEXT_PUBLIC_OPERATOR_URL ?? "http://127.0.0.1:8788";

interface Status {
  cluster: string;
  admin: string;
  sol: number;
  paused: boolean;
  nextRoundId: number;
  treasuryMicro: string;
  busy: string | null;
  bond: { perRoundMicro: string; reservedMicro: string; vaultMicro: string } | null;
  cases: { caseId: string; title: string; blocker: string | null; sealed: boolean; status: string | null; inPool: boolean; inVault: boolean }[];
  pool: { size: number; ok: boolean; problems: string[]; orphans: string[] };
  rounds: { roundId: number; state: string; status: string; startTs: number; endTs: number; players: number; winner: number | null }[];
  keepers: { roundId: number; state: "running" | "done" | "failed"; reason: string | null; log: string[] }[];
}

const micro = (m: string) => usd(Number(m) / 1e6);
const when = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

async function call<T>(token: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Cannot reach the operator process. Start it with: pnpm operator");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `The operator process answered ${res.status}.`);
  return data;
}

function Panel({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`surface p-5 ${className}`}>
      <h2 className="mb-3 text-3xl">{title}</h2>
      {children}
    </section>
  );
}

export function OperatorConsole() {
  const [token, setToken] = useState("");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [startIn, setStartIn] = useState(240);
  const [bondUsdc, setBondUsdc] = useState(20);
  const [acceptOrphans, setAcceptOrphans] = useState(false);
  const tokenRef = useRef("");

  const refresh = useCallback(async () => {
    if (!tokenRef.current) return;
    try {
      setStatus(await call<Status>(tokenRef.current, "/status"));
      setError((e) => (e?.startsWith("Cannot reach") || e?.startsWith("Missing") ? null : e));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    void refresh();
    const id = setInterval(refresh, 3_000);
    return () => clearInterval(id);
  }, [token, refresh]);

  const act = async <R,>(path: string, body: unknown, done: (r: R) => string) => {
    setWorking(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(done(await call<R>(tokenRef.current, path, body)));
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(false);
    }
  };

  if (!token) {
    return (
      <main className="mx-auto max-w-xl px-4 py-12 sm:px-6">
        <h1 className="text-6xl">Operator</h1>
        <p className="mt-3 text-dim">
          Run <span className="num text-bone">pnpm operator</span> in a terminal on this machine. It prints a token. Paste it here.
        </p>
        <form
          className="mt-6 flex flex-col gap-3 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            const t = draft.trim();
            if (!t) return;
            tokenRef.current = t;
            setToken(t);
          }}
        >
          <label htmlFor="op-token" className="sr-only">
            Operator token
          </label>
          <input
            id="op-token"
            type="password"
            autoComplete="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Operator token"
            className="num min-w-0 flex-1 bg-wall/70 px-3 py-3"
          />
          <Button type="submit">Connect</Button>
        </form>
      </main>
    );
  }

  const approved = status?.cases.filter((c) => !c.blocker) ?? [];
  const unsealed = approved.filter((c) => !c.sealed);
  const runningKeeper = status?.keepers.find((k) => k.state === "running");
  const locked = working || !!status?.busy;

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-6xl">Operator</h1>
        <button
          type="button"
          className="text-sm text-dim underline hover:text-bone"
          onClick={() => {
            tokenRef.current = "";
            setToken("");
            setStatus(null);
          }}
        >
          Disconnect
        </button>
      </div>

      <div className="mt-3 min-h-6" role="status" aria-live="polite">
        {error ? <p role="alert" className="text-tape">{error}</p> : notice ? <p className="text-mint">{notice}</p> : status?.busy ? <p className="text-dim">Working: {status.busy}…</p> : null}
      </div>

      {!status ? (
        <p className="mt-6 text-dim">Connecting…</p>
      ) : (
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <Panel title="New round">
            <p className="text-sm text-dim">
              Next round is <span className="num text-bone">#{status.nextRoundId}</span>. The case pool holds {status.pool.size}. The keeper starts by itself and draws the case, releases the clues and reveals the answer.
            </p>
            {status.pool.problems.length ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-tape">
                {status.pool.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            ) : null}
            {status.pool.orphans.length ? (
              <div className="mt-2 text-sm">
                <p className="text-tape">
                  The pool holds {status.pool.orphans.length} case{status.pool.orphans.length === 1 ? "" : "s"} this operator has no answer for (<span className="num">{status.pool.orphans.map((h) => h.slice(0, 8)).join(", ")}</span>, sealed by an old test run). If one is drawn, the round cannot be revealed and every player is refunded. A draw removes the case from the pool, so it can only waste one round.
                </p>
                <label className="mt-2 flex items-center gap-2">
                  <input type="checkbox" checked={acceptOrphans} onChange={(e) => setAcceptOrphans(e.target.checked)} className="h-4 w-4 accent-tungsten" />
                  Run the round anyway
                </label>
              </div>
            ) : null}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <label className="text-sm text-dim" htmlFor="start-in">
                Starts in
              </label>
              <select id="start-in" value={startIn} onChange={(e) => setStartIn(Number(e.target.value))} className="bg-wall/70 px-3 py-2.5 text-base">
                <option value={120}>2 minutes</option>
                <option value={240}>4 minutes</option>
                <option value={600}>10 minutes</option>
                <option value={1800}>30 minutes</option>
              </select>
              <Button disabled={locked || status.pool.problems.length > 0 || (status.pool.orphans.length > 0 && !acceptOrphans) || status.paused || !!runningKeeper} onClick={() => act("/rounds", { startInSecs: startIn, acceptOrphans }, (r: { roundId: number }) => `Round ${r.roundId} created. The keeper is running.`)}>
                Create round
              </Button>
            </div>
            {runningKeeper ? <p className="mt-2 text-sm text-dim">The keeper is still running round {runningKeeper.roundId}. Wait for it to finish before creating another.</p> : null}
            {status.paused ? <p className="mt-2 text-sm text-tape">The program is paused, so no round can be created.</p> : null}
          </Panel>

          <Panel title="Cases">
            <ul className="divide-y divide-line/70">
              {approved.map((c) => (
                <li key={c.caseId} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="font-semibold">{c.title}</p>
                    <p className="num text-xs text-dim">{c.caseId}</p>
                  </div>
                  <p className={`shrink-0 text-right text-sm ${c.sealed ? "text-mint" : "text-tungsten"}`}>
                    {c.sealed ? (c.inPool ? "Sealed, in the pool" : `Sealed (${c.status})`) : "Approved, not sealed"}
                  </p>
                </li>
              ))}
            </ul>
            {status.cases.length > approved.length ? (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-dim hover:text-bone">{status.cases.length - approved.length} cases need a reviewer&apos;s approval</summary>
                <ul className="num mt-2 grid gap-x-4 text-xs text-dim sm:grid-cols-2">
                  {status.cases.filter((c) => c.blocker).map((c) => (
                    <li key={c.caseId} className="truncate">
                      {c.caseId} · {c.title}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {approved.length === 0 ? (
              <p className="mt-3 text-sm text-dim">
                No case is approved. A person has to read a case and approve it, for example <span className="num text-bone">pnpm cases approve lineup-010 &quot;Your name&quot;</span>.
              </p>
            ) : null}
            <div className="mt-4">
              <Button
                variant={unsealed.length ? "primary" : "quiet"}
                disabled={locked || unsealed.length === 0}
                onClick={() => act("/seal", {}, (r: { results: { caseId: string; result: string }[] }) => r.results.map((x) => `${x.caseId}: ${x.result}`).join(" · "))}
              >
                {unsealed.length ? `Seal ${unsealed.length} case${unsealed.length === 1 ? "" : "s"}` : "Nothing to seal"}
              </Button>
            </div>
          </Panel>

          <Panel title="Program and bond">
            <dl className="num grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
              <dt className="text-dim">Cluster</dt>
              <dd>{status.cluster}</dd>
              <dt className="text-dim">Admin</dt>
              <dd className="truncate">{status.admin}</dd>
              <dt className="text-dim">SOL</dt>
              <dd>{status.sol.toFixed(3)}</dd>
              <dt className="text-dim">Treasury</dt>
              <dd>{micro(status.treasuryMicro)}</dd>
              <dt className="text-dim">Bond per round</dt>
              <dd>{status.bond ? micro(status.bond.perRoundMicro) : "no bond set up"}</dd>
              <dt className="text-dim">Bond in vault</dt>
              <dd>{status.bond ? `${micro(status.bond.vaultMicro)} (${micro(status.bond.reservedMicro)} held for open rounds)` : "–"}</dd>
            </dl>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <label className="sr-only" htmlFor="bond-add">
                USDC to add to the bond
              </label>
              <input id="bond-add" type="number" min={1} step={1} value={bondUsdc} onChange={(e) => setBondUsdc(Number(e.target.value))} className="num w-24 bg-wall/70 px-2 py-2.5 text-center" />
              <Button variant="quiet" disabled={locked || !status.bond} onClick={() => act("/bond/fund", { usdc: bondUsdc }, () => `Added ${bondUsdc} USDC to the bond.`)}>
                Add to bond
              </Button>
              <Button variant={status.paused ? "primary" : "danger"} disabled={locked} onClick={() => act("/pause", { paused: !status.paused }, () => (status.paused ? "Rounds can be created again." : "The program is paused."))}>
                {status.paused ? "Unpause" : "Pause the program"}
              </Button>
            </div>
          </Panel>

          <Panel title="Rounds">
            {status.rounds.length === 0 ? (
              <p className="text-sm text-dim">No rounds yet.</p>
            ) : (
              <ul className="divide-y divide-line/70">
                {status.rounds.map((r) => {
                  const k = status.keepers.find((x) => x.roundId === r.roundId);
                  const finished = r.state === "settled" || r.state === "refund";
                  return (
                    <li key={r.roundId} className="flex items-center justify-between gap-3 py-2">
                      <div>
                        <p className="font-semibold">
                          Round {r.roundId} <span className="font-normal text-dim">· {r.state}</span>
                        </p>
                        <p className="num text-xs text-dim">
                          {when(r.startTs)} to {when(r.endTs)} · {r.players} player{r.players === 1 ? "" : "s"}
                          {r.winner !== null ? ` · culprit ${"ABCD"[r.winner]}` : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right text-sm">
                        {k?.state === "running" ? (
                          <span className="text-tungsten">Keeper running</span>
                        ) : k?.state === "failed" ? (
                          <span className="text-tape">Keeper stopped</span>
                        ) : (
                          <Button
                            variant="quiet"
                            className="!px-3 !py-2 !text-base"
                            disabled={locked || finished}
                            onClick={() => act(`/rounds/${r.roundId}/keeper`, {}, () => `Keeper started for round ${r.roundId}.`)}
                          >
                            {k?.state === "done" ? "Run keeper again" : "Start keeper"}
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          {status.keepers.length ? (
            <Panel title="Keeper log" className="lg:col-span-2">
              {status.keepers.map((k) => (
                <div key={k.roundId} className="mt-2 first:mt-0">
                  <p className="text-sm">
                    Round {k.roundId}: <span className={k.state === "failed" ? "text-tape" : k.state === "done" ? "text-mint" : "text-tungsten"}>{k.state}</span>
                    {k.reason ? <span className="text-dim"> · {k.reason}</span> : null}
                  </p>
                  <pre className="num mt-1 max-h-56 overflow-auto bg-wall/70 p-3 text-xs leading-relaxed text-dim">{k.log.join("\n") || "No output yet."}</pre>
                </div>
              ))}
            </Panel>
          ) : null}
        </div>
      )}
    </main>
  );
}
