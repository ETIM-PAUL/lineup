"use client";

import { WalletProvider as AdapterProvider, useWallet as useAdapter } from "@solana/wallet-adapter-react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import type { PublicKey, Transaction } from "@solana/web3.js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "./Button";

/**
 * The app's wallet, on top of the wallet adapter. Wallets that follow the Wallet Standard (Phantom, Solflare,
 * Backpack and others) are found automatically, so no per-wallet code is needed.
 */
interface WalletCtx {
  connected: boolean;
  /** Shortened address for display, or "" when not connected. */
  address: string;
  publicKey: PublicKey | null;
  connect: () => void;
  disconnect: () => void;
  signTransaction: ((tx: Transaction) => Promise<Transaction>) | null;
}

const Ctx = createContext<WalletCtx | null>(null);
export const shortAddress = (a: string) => (a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

function Inner({ children }: { children: React.ReactNode }) {
  const w = useAdapter();
  const [picking, setPicking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const wantConnect = useRef(false);

  const installed = useMemo(
    () => w.wallets.filter((x) => x.readyState === WalletReadyState.Installed || x.readyState === WalletReadyState.Loadable),
    [w.wallets],
  );

  // After the player picks a wallet, connect once the adapter has selected it.
  useEffect(() => {
    if (wantConnect.current && w.wallet && !w.connected && !w.connecting) {
      wantConnect.current = false;
      w.connect().catch((e: Error) => setMessage(e.message || "The wallet did not connect."));
    }
  }, [w, w.wallet]);

  const connect = useCallback(() => {
    setMessage(null);
    if (installed.length === 0) {
      setMessage("No Solana wallet found. Install Phantom, Solflare or Backpack, then reload this page.");
      setPicking(true);
    } else if (installed.length === 1) {
      wantConnect.current = true;
      if (w.wallet?.adapter.name === installed[0]!.adapter.name) {
        wantConnect.current = false;
        w.connect().catch((e: Error) => setMessage(e.message || "The wallet did not connect."));
      } else w.select(installed[0]!.adapter.name);
    } else setPicking(true);
  }, [installed, w]);

  const value = useMemo<WalletCtx>(
    () => ({
      connected: w.connected,
      address: w.publicKey ? shortAddress(w.publicKey.toBase58()) : "",
      publicKey: w.publicKey,
      connect,
      disconnect: () => void w.disconnect(),
      signTransaction: w.signTransaction ? (tx) => w.signTransaction!(tx) : null,
    }),
    [w, connect],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {picking ? (
        <div role="dialog" aria-modal="true" aria-label="Choose a wallet" className="fixed inset-0 z-50 grid place-items-center bg-silhouette/80 p-4">
          <div className="w-full max-w-sm border border-line bg-raised p-5">
            <h2 className="text-3xl">Connect a wallet</h2>
            {message ? (
              <p className="mt-3 text-sm text-tape" role="alert">
                {message}
              </p>
            ) : null}
            <ul className="mt-4 space-y-2">
              {installed.map((x) => (
                <li key={x.adapter.name}>
                  <Button
                    variant="quiet"
                    className="w-full justify-start"
                    onClick={() => {
                      setPicking(false);
                      wantConnect.current = true;
                      if (w.wallet?.adapter.name === x.adapter.name) {
                        wantConnect.current = false;
                        w.connect().catch((e: Error) => setMessage(e.message));
                      } else w.select(x.adapter.name);
                    }}
                  >
                    {x.adapter.name}
                  </Button>
                </li>
              ))}
            </ul>
            <Button variant="quiet" className="mt-4 w-full" onClick={() => setPicking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : message ? (
        <p role="alert" className="sr-only">
          {message}
        </p>
      ) : null}
    </Ctx.Provider>
  );
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  return (
    <AdapterProvider wallets={[]} autoConnect>
      <Inner>{children}</Inner>
    </AdapterProvider>
  );
}

export function useWallet(): WalletCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet must be used inside WalletProvider");
  return v;
}
