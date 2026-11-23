"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { NAV, isActive } from "./nav";

/** Hand-drawn icons, one stroke weight, so the tab bar looks like part of the room and not a kit. */
const ICON: Record<string, React.ReactNode> = {
  "/": <path d="M3 11 12 4l9 7M6 10v10h12V10M10 20v-6h4v6" />,
  "/round": (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 8v5l3 2M9 3h6" />
    </>
  ),
  "/collection": <path d="M3 7h7l2 2h9v10H3zM3 7V5h7l2 2" />,
  "/leaderboard": <path d="M4 20V12h4v8M10 20V5h4v15M16 20v-6h4v6" />,
  "/profile": (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1-5 4-7 8-7s7 2 8 7" />
    </>
  ),
};

function Bar() {
  const path = usePathname();
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 bg-raised pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_rgba(239,232,213,0.08)] md:hidden"
      style={{ minHeight: "var(--tab-h)" }}
    >
      {NAV.map((n) => {
        const active = isActive(n.href, path);
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? "page" : undefined}
            aria-label={n.label}
            className={`flex flex-col items-center justify-center gap-1 py-2 text-xs font-medium ${active ? "text-bone" : "text-dim"}`}
          >
            <svg
              viewBox="0 0 24 24"
              className={`h-6 w-6 ${active ? "text-tungsten" : ""}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {ICON[n.href]}
            </svg>
            {n.short}
          </Link>
        );
      })}
    </nav>
  );
}

/** A phone gets a tab bar; a desktop gets the nav in the header. `usePathname` needs Suspense on dynamic routes. */
export function BottomNav() {
  return (
    <Suspense fallback={null}>
      <Bar />
    </Suspense>
  );
}
