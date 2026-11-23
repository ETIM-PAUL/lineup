import type { Metadata } from "next";
import { Suspense } from "react";
import { ProfileView } from "@/components/ProfileView";

export const metadata: Metadata = { title: "Detective | Lineup" };

async function Profile({ params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  // Wallet addresses are base58, 32 to 44 characters. Anything else is not a wallet, so do not even ask the indexer.
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-5xl">That is not a wallet address</h1>
      </main>
    );
  }
  return <ProfileView wallet={wallet} />;
}

export default function ProfileByWalletPage(props: PageProps<"/profile/[wallet]">) {
  return (
    <Suspense fallback={<p role="status" className="px-4 py-10 text-dim">Loading…</p>}>
      <Profile params={props.params} />
    </Suspense>
  );
}
