"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "./Button";
import { useWallet } from "./WalletProvider";

const NAV = [
  { href: "/", label: "Lobby" },
  { href: "/round", label: "Live round" },
  { href: "/collection", label: "Case files" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/profile", label: "My record" },
];

export function AppHeader() {
  const path = usePathname();
  const { connected, address, connect, disconnect } = useWallet();
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-3 px-4 py-3 sm:px-6">
        <Link href="/" className="font-display text-3xl font-extrabold leading-none text-bone">
          Lineup
        </Link>
        <nav aria-label="Main" className="order-3 flex w-full gap-5 overflow-x-auto sm:order-none sm:w-auto">
          {NAV.map((n) => {
            const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap border-b-2 py-1 ${
                  active ? "border-tungsten text-bone" : "border-transparent text-dim hover:text-bone"
                }`}
              >
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <span className="border border-line px-2 py-1 text-sm text-dim">Devnet</span>
          {connected ? (
            <Button
              variant="quiet"
              className="!px-4 !py-2 !text-lg"
              onClick={disconnect}
              aria-label={`Disconnect wallet ${address}`}
            >
              {address}
            </Button>
          ) : (
            <Button className="!px-4 !py-2 !text-lg" onClick={connect}>
              Connect wallet
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
