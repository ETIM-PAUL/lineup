import { describe, expect, it, vi } from "vitest";
import { IndexerUnavailable, fetchLeaderboard, fetchProfile, fetchRounds, isLoss, moneyText, shortWallet } from "./indexer";

const json = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("indexer client", () => {
  it("asks the right URL and returns the body", async () => {
    const f = json({ period: "daily", updatedAt: 1, rows: [] });
    expect(await fetchLeaderboard("daily", f, "http://idx")).toEqual({ period: "daily", updatedAt: 1, rows: [] });
    expect((f as unknown as { mock: { calls: string[][] } }).mock.calls[0]![0]).toBe("http://idx/leaderboard?period=daily&limit=50");
  });
  it("treats 404 as 'no data' but a 500 or a dead network as the service being unavailable", async () => {
    expect(await fetchProfile("W", json({}, 404), "http://idx")).toBeNull();
    await expect(fetchProfile("W", json({}, 500), "http://idx")).rejects.toBeInstanceOf(IndexerUnavailable);
    await expect(fetchLeaderboard("all", (async () => { throw new Error("offline"); }) as never, "http://idx")).rejects.toThrow(/Could not reach/);
    await expect(fetchLeaderboard("all", json({}), "")).rejects.toThrow(/No indexer/);
  });
  it("a missing lobby is an empty list, and the wallet is URL-encoded", async () => {
    expect(await fetchRounds(json({}, 404), "http://idx")).toEqual({ now: 0, rounds: [] });
    const f = json({}, 404);
    await fetchProfile("a/b", f, "http://idx");
    expect((f as unknown as { mock: { calls: string[][] } }).mock.calls[0]![0]).toBe("http://idx/profile/a%2Fb");
  });
});

describe("display helpers", () => {
  it("formats signed money strings and shortens wallets", () => {
    expect(moneyText("28.60")).toBe("$28.60");
    expect(moneyText("-0.50")).toBe("-$0.50");
    expect(isLoss("-0.50")).toBe(true);
    expect(isLoss("0.00")).toBe(false);
    expect(shortWallet("4Nd1mYQq9sQxPqkd9Zq7xq1m9wvj1tWmzCJJwYtVfaGt")).toBe("4Nd1…faGt");
    expect(shortWallet("short")).toBe("short");
  });
});
