import { PublicKey } from "@solana/web3.js";
import { DELEGATION_PROGRAM_ID, endpoints, type Cluster } from "@lineup/shared";
import idl from "./lineup.idl.json";

/** Everything the live round needs to know about where it runs. Public values only. */
export const CLUSTER = (process.env.NEXT_PUBLIC_CLUSTER ?? "devnet") as Cluster;
export const BASE_RPC = process.env.NEXT_PUBLIC_BASE_RPC ?? endpoints[CLUSTER].base.http;
/** Only for the "my case files" lookup, which needs `getProgramAccounts`. Many free RPC plans refuse that call, so it can use another endpoint. */
export const SCAN_RPC = process.env.NEXT_PUBLIC_SCAN_RPC ?? endpoints[CLUSTER].base.http;
export const ER_RPC = process.env.NEXT_PUBLIC_ER_RPC ?? endpoints[CLUSTER].er.http;
export const ER_WS = process.env.NEXT_PUBLIC_ER_WS ?? endpoints[CLUSTER].er.ws;
export const PROGRAM_ID = new PublicKey(idl.address);
export const DELEGATION_PROGRAM = new PublicKey(DELEGATION_PROGRAM_ID);
export const SESSION_PROGRAM = new PublicKey("KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5");
export const MAGIC_PROGRAM = new PublicKey("Magic11111111111111111111111111111111111111");
export const MPL_CORE_PROGRAM = new PublicKey("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");
export const USDC_MINT = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT ?? "FjFrsNGMPFwtZ2Cy3txc5MM1QGt5P4LQLW7R4RpNR8r1");
/** The devnet test-USDC faucet (services/backend). Empty means "ask the host for funds". */
export const FAUCET_URL = process.env.NEXT_PUBLIC_FAUCET_URL ?? "";
/** The case service (public card, reveal bundle). */
export const CASE_SERVICE_URL = process.env.NEXT_PUBLIC_CASE_SERVICE_URL ?? "";
