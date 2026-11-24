import { ROUND_LENGTH_SECS } from '@lineup/shared';

export * from './keeper/decide';
export * from './keeper/keeper';
export * from './keeper/solana';
export * from './cases/vault';
export * from './cases/release';
export * from './cases/sealing';
export * from './cases/bundle';
export * from './cases/server';
export * from './cases/chain';
export * from './operator/guards';
export * from './operator/service';
export * from './operator/server';
export * from './operator/solana';

if (process.argv[1]?.endsWith('index.ts')) console.log(`lineup backend (round length ${ROUND_LENGTH_SECS}s). Commands: pnpm --filter @lineup/backend seal | serve`);
export * from './faucet/faucet';
export * from './faucet/mint';
export * from './cases/collectible';
export * from './indexer/events';
export * from './indexer/index-state';
export * from './indexer/tail';
export * from './indexer/solana';
