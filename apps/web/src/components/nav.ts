export interface NavItem {
  href: string;
  label: string;
  /** The short word used under the icon on a phone. */
  short: string;
}

export const NAV: NavItem[] = [
  { href: "/", label: "Lobby", short: "Lobby" },
  { href: "/round", label: "Live round", short: "Round" },
  { href: "/collection", label: "Case files", short: "Files" },
  { href: "/leaderboard", label: "Leaderboard", short: "Board" },
  { href: "/profile", label: "My record", short: "Me" },
];

export const isActive = (href: string, path: string) => (href === "/" ? path === "/" : path.startsWith(href));
