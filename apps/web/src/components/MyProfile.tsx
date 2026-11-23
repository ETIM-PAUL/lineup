"use client";

import { Button } from "./Button";
import { ProfileView } from "./ProfileView";
import { useWallet } from "./WalletProvider";

export function MyProfile() {
  const w = useWallet();
  if (!w.publicKey) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-5xl">Your record</h1>
        <p className="mt-3 text-dim">Connect your wallet to see your cases solved, profit and streaks.</p>
        <Button className="mt-4" onClick={w.connect}>Connect wallet</Button>
      </main>
    );
  }
  return <ProfileView wallet={w.publicKey.toBase58()} />;
}
