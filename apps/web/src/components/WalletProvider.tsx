"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

/** Prototype wallet: no real connection. Phase 13 replaces this with the wallet adapter. */
interface WalletCtx {
  connected: boolean;
  address: string;
  connect: () => void;
  disconnect: () => void;
}

const Ctx = createContext<WalletCtx | null>(null);
const MOCK_ADDRESS = "7xKp…9fQ2";

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [connected, setConnected] = useState(false);
  const connect = useCallback(() => setConnected(true), []);
  const disconnect = useCallback(() => setConnected(false), []);
  const value = useMemo(
    () => ({ connected, address: MOCK_ADDRESS, connect, disconnect }),
    [connected, connect, disconnect],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet must be used inside WalletProvider");
  return v;
}
