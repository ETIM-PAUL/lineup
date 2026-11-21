/**
 * Solana devnet + MagicBlock Ephemeral Rollup endpoints.
 * Source: docs.magicblock.gg quickstart. SDK 0.20.x reads only validator-2.0 commit logs,
 * so we use devnet-us (validator 2.0) as the ER.
 */
export const DELEGATION_PROGRAM_ID = 'DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh';

export const devnet = {
  base: { http: 'https://api.devnet.solana.com', ws: 'wss://api.devnet.solana.com' },
  er: {
    http: 'https://devnet-us.magicblock.app',
    ws: 'wss://devnet-us.magicblock.app',
    /** ER validator identity to pin in the delegate instruction. */
    validator: 'MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd',
  },
  router: { http: 'https://devnet-router.magicblock.app' },
} as const;

export const localnet = {
  base: { http: 'http://127.0.0.1:8899', ws: 'ws://127.0.0.1:8900' },
  er: {
    http: 'http://127.0.0.1:7799',
    ws: 'ws://127.0.0.1:7800',
    validator: 'mAGicPQYBMvcYveUZA5F5UNNwyHvfYh5xkLS2Fr1mev',
  },
} as const;

export type Cluster = 'devnet' | 'localnet';
export const endpoints = { devnet, localnet } as const;
