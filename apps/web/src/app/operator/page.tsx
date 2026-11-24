import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OperatorConsole } from "@/components/OperatorConsole";

export const metadata: Metadata = { title: "Operator | Lineup", robots: { index: false } };

/**
 * The operator's page. It only exists when the web app is started with OPERATOR_UI=1 on the operator's own machine,
 * and it can only do anything while `pnpm operator` is running there: the page holds no keys, it just talks to
 * that local process.
 */
export default function OperatorPage() {
  if (process.env.OPERATOR_UI !== "1") notFound();
  return <OperatorConsole />;
}
