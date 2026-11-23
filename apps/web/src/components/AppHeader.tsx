"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "./Button";
import { NAV, isActive } from "./nav";
import { useWallet } from "./WalletProvider";

/** Four figures of different heights: the lineup, as a mark. */
export function Mark({ className = "h-6" }: { className?: string }) {
  const bars = [
    { x: 0, h: 14, c: "var(--ice)" },
    { x: 7, h: 9, c: "var(--violet)" },
    { x: 14, h: 20, c: "var(--mint)" },
    { x: 21, h: 12, c: "var(--rose)" },
  ];
  return (
    <svg viewBox="0 0 26 22" className={className} aria-hidden="true">
      {bars.map((b) => (
        <rect key={b.x} x={b.x} y={22 - b.h} width="5" height={b.h} fill={b.c} />
      ))}
    </svg>
  );
}

export function AppHeader() {
  const path = usePathname();
  const { connected, address, connect, disconnect } = useWallet();
  return (
    <header className="sticky top-0 z-40 bg-wall/92 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5" aria-label="Lineup, home">
          <Mark />
          <span className="font-display text-3xl font-extrabold leading-none text-bone">Lineup</span>
        </Link>
        <nav aria-label="Main" className="hidden h-full gap-1 md:flex">
          {NAV.map((n) => {
            const active = isActive(n.href, path);
            return (
              <Link
                key={n.href}
                href={n.href}
                aria-current={active ? "page" : undefined}
                className={`relative flex items-center px-3 text-[0.95rem] font-medium ${
                  active ? "text-bone" : "text-dim hover:text-bone"
                }`}
              >
                {n.label}
                {active ? <span className="absolute inset-x-3 bottom-0 h-0.5 bg-tungsten" aria-hidden="true" /> : null}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-sm text-dim" title="Test network. Nothing here is real money.">
            <span className="h-1.5 w-1.5 rounded-full bg-tungsten" aria-hidden="true" />
            Devnet
          </span>
          {connected ? (
            <Button variant="quiet" className="!px-3.5 !py-2 !text-lg" onClick={disconnect} aria-label={`Disconnect wallet ${address}`}>
              <span className="num font-sans text-sm font-semibold">{address}</span>
            </Button>
          ) : (
            <Button className="!px-4 !py-2 !text-lg" onClick={connect}>
              Connect wallet
            </Button>
          )}
        </div>
      </div>
      <div className="h-px bg-gradient-to-r from-transparent via-line to-transparent" aria-hidden="true" />
    </header>
  );
}
