// Public seed labels. Only well-known program ids and burn/system addresses are included here;
// CEX hot wallets are not seeded by default because we could not verify them — add verified
// addresses with a public source in the `source` field.

export interface SeedLabel {
  address: string;
  name: string;
  kind: 'program' | 'cex' | 'hub' | 'burn' | 'launchpad';
  source: string;
}

export const PROGRAM_IDS = {
  system: '11111111111111111111111111111111',
  splToken: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  token2022: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  associatedToken: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  metaplexMetadata: 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s',
  pumpFun: '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
  pumpAmm: 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA',
  raydiumLaunchLab: 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj',
  meteoraDbc: 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',
  raydiumAmmV4: '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
  raydiumCpmm: 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C',
  raydiumClmm: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
  orcaWhirlpool: 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
  meteoraDlmm: 'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo',
  jupiterV6: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
} as const;

export const WELL_KNOWN_MINTS = {
  WSOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
} as const;

export const LAUNCH_PLATFORM_BY_PROGRAM: Record<string, string> = {
  [PROGRAM_IDS.pumpFun]: 'pump.fun',
  [PROGRAM_IDS.raydiumLaunchLab]: 'Raydium LaunchLab',
  [PROGRAM_IDS.meteoraDbc]: 'Meteora DBC',
};

export const SEED_LABELS: SeedLabel[] = [
  { address: PROGRAM_IDS.system, name: 'System Program', kind: 'program', source: 'Solana runtime' },
  { address: PROGRAM_IDS.splToken, name: 'SPL Token Program', kind: 'program', source: 'Solana Program Library' },
  { address: PROGRAM_IDS.token2022, name: 'Token-2022 Program', kind: 'program', source: 'Solana Program Library' },
  { address: PROGRAM_IDS.pumpFun, name: 'pump.fun', kind: 'launchpad', source: 'pump.fun program id' },
  { address: PROGRAM_IDS.pumpAmm, name: 'PumpSwap AMM', kind: 'program', source: 'pump.fun' },
  { address: PROGRAM_IDS.raydiumLaunchLab, name: 'Raydium LaunchLab', kind: 'launchpad', source: 'Raydium docs' },
  { address: PROGRAM_IDS.meteoraDbc, name: 'Meteora DBC', kind: 'launchpad', source: 'Meteora docs' },
  { address: PROGRAM_IDS.jupiterV6, name: 'Jupiter Aggregator v6', kind: 'program', source: 'Jupiter docs' },
  { address: '1nc1nerator11111111111111111111111111111111', name: 'Incinerator (burn)', kind: 'burn', source: 'Solana' },
];

const SEED_BY_ADDRESS = new Map(SEED_LABELS.map((s) => [s.address, s]));
export const seedLabelFor = (address: string) => SEED_BY_ADDRESS.get(address);
