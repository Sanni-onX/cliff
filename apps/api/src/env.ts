import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === undefined || v === '' ? undefined : ['1', 'true', 'yes'].includes(v.toLowerCase()));

/**
 * A public origin. Accepts what people paste from a hosting dashboard
 * ("app.up.railway.app", "https://app.up.railway.app/") and stores the bare
 * origin. A value that still is not a URL stops startup with a clear message,
 * rather than failing later inside every POST request.
 */
const origin = (name: string) =>
  z
    .string()
    .transform((v, ctx) => {
      let s = v.trim().replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(s)) s = (/^(localhost|127\.0\.0\.1)(:|$)/.test(s) ? 'http://' : 'https://') + s;
      try {
        return new URL(s).origin;
      } catch {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${name} must be a URL such as https://cliff.up.railway.app (got "${v}")` });
        return z.NEVER;
      }
    });

const schema = z.object({
  COINGECKO_API_KEY: z.string().optional().default(''),
  HELIUS_API_KEY: z.string().optional().default(''),
  ALCHEMY_SOLANA_RPC_URL: z.string().optional().default(''),
  JUPITER_API_KEY: z.string().optional().default(''),
  DATABASE_URL: z.string().optional().default('file:./data/cliff.db'),
  DATABASE_AUTH_TOKEN: z.string().optional().default(''),
  PUBLIC_APP_URL: origin('PUBLIC_APP_URL').optional().default('http://localhost:5173'),
  EXPLORER_BASE_URL: z.string().optional().default('https://solscan.io'),
  PORT: z.coerce.number().optional().default(8787),
  COINGECKO_RPS: z.coerce.number().optional().default(8),
  HELIUS_RPS: z.coerce.number().optional().default(8),
  ALCHEMY_RPS: z.coerce.number().optional().default(10),
  JUPITER_RPS: z.coerce.number().optional().default(1),
  SMART_MONEY_CRAWL: bool,
  SMART_MONEY_CRAWL_MINUTES: z.coerce.number().optional().default(10),
  LAUNCH_WATCH_SECONDS: z.coerce.number().optional().default(15),
  SMART_MONEY_CRAWL_TOKENS: z.coerce.number().optional().default(25),
  RATE_LIMIT_READS_PER_MIN: z.coerce.number().optional().default(240),
  RATE_LIMIT_WRITES_PER_MIN: z.coerce.number().optional().default(20),
  TRUST_PROXY: bool,
  CORS_EXTRA_ORIGINS: z.string().optional().default(''),
});

export const env = schema.parse(process.env);

export const configured = {
  coingecko: env.COINGECKO_API_KEY.length > 0,
  helius: env.HELIUS_API_KEY.length > 0,
  alchemy: env.ALCHEMY_SOLANA_RPC_URL.length > 0,
  jupiter: true, // keyless quoting works at 0.5 rps
};

export class NotConfiguredError extends Error {
  constructor(public provider: string) {
    super(`${provider} is not configured — set its key in .env`);
  }
}
