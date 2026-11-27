import type { Metadata } from "next";
import { Suspense } from "react";
import { Big_Shoulders, Courier_Prime, Libre_Franklin } from "next/font/google";
import "./globals.css";
import { AppHeader } from "@/components/AppHeader";
import { BottomNav } from "@/components/BottomNav";
import { WalletProvider } from "@/components/WalletProvider";

const bigShoulders = Big_Shoulders({
  variable: "--font-big-shoulders",
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  // Next has no size data for this family, so it cannot build a matching fallback and warns on every compile.
  adjustFontFallback: false,
});

const libreFranklin = Libre_Franklin({
  variable: "--font-franklin",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const courierPrime = Courier_Prime({
  variable: "--font-courier-prime",
  subsets: ["latin"],
  weight: ["400", "700"],
});

export const metadata: Metadata = {
  title: "Lineup",
  description:
    "A murder mystery where every suspect is a stock. Clues drop live, prices move, and you keep what you win.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${bigShoulders.variable} ${courierPrime.variable} ${libreFranklin.variable} h-full`}>
      <body className="min-h-full flex flex-col pb-[var(--tab-h)] md:pb-0">
        <WalletProvider>
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:bg-tungsten focus:px-3 focus:py-2 focus:text-wall"
          >
            Skip to content
          </a>
          {/* usePathname() is only known at request time on dynamic routes, so the header waits behind Suspense. */}
          <Suspense fallback={<header className="h-14" />}>
            <AppHeader />
          </Suspense>
          <div id="main" className="flex-1">
            {children}
          </div>
          <BottomNav />
        </WalletProvider>
      </body>
    </html>
  );
}
