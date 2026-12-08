import { useQuery } from '@tanstack/react-query';
import type {
  BundlesResponse,
  DeployerSummary,
  ExecutionResponse,
  HoldersResponse,
  RiskReport,
  TokenDossier,
  TradersResponse,
  TxView,
  WalletProfile,
} from '@cliff/core';
import { api } from './api';

export const useDossier = (mint: string | undefined) =>
  useQuery({ queryKey: ['dossier', mint], queryFn: () => api<TokenDossier>(`/api/token/${mint}/dossier`), enabled: !!mint, staleTime: 60_000 });
export const useRisk = (mint: string | undefined) =>
  useQuery({ queryKey: ['risk', mint], queryFn: () => api<RiskReport>(`/api/token/${mint}/risk`), enabled: !!mint, staleTime: 60_000 });
export const useHolders = (mint: string | undefined) =>
  useQuery({ queryKey: ['holders', mint], queryFn: () => api<HoldersResponse>(`/api/token/${mint}/holders`), enabled: !!mint, staleTime: 120_000 });
export type HolderPoint = [string, number];
export const useHoldersChart = (mint: string | undefined, days: '7' | '30' | 'max') =>
  useQuery({
    queryKey: ['holders_chart', mint, days],
    queryFn: () => api<{ points: HolderPoint[]; asOf: number }>(`/api/token/${mint}/holders_chart?days=${days}`),
    enabled: !!mint,
    staleTime: 600_000,
    retry: false,
  });
export const useTraders = (mint: string | undefined, enabled = true) =>
  useQuery({ queryKey: ['traders', mint], queryFn: () => api<TradersResponse>(`/api/token/${mint}/traders`), enabled: !!mint && enabled, staleTime: 120_000 });
export const useDeployer = (mint: string | undefined, enabled = true) =>
  useQuery({ queryKey: ['deployer', mint], queryFn: () => api<DeployerSummary>(`/api/token/${mint}/deployer`), enabled: !!mint && enabled, staleTime: 300_000 });
export const useBundles = (mint: string | undefined) =>
  useQuery({ queryKey: ['bundles', mint], queryFn: () => api<BundlesResponse | { pending: true }>(`/api/token/${mint}/bundles`), enabled: !!mint, staleTime: 300_000 });
export const useWallet = (addr: string | undefined) =>
  useQuery({ queryKey: ['wallet', addr], queryFn: () => api<WalletProfile>(`/api/wallet/${addr}/profile`), enabled: !!addr, staleTime: 120_000 });
export const useTx = (sig: string | undefined) => useQuery({ queryKey: ['tx', sig], queryFn: () => api<TxView>(`/api/tx/${sig}`), enabled: !!sig, staleTime: Infinity });

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}
export const useOhlcv = (mint: string | undefined, pool: string | null | undefined, tf: string) =>
  useQuery({ queryKey: ['ohlcv', pool, tf], queryFn: () => api<{ candles: Candle[] }>(`/api/token/${mint}/ohlcv?pool=${pool}&tf=${tf}`), enabled: !!mint && !!pool, staleTime: 60_000 });

export interface TradeRow {
  signature: string;
  wallet: string | null;
  kind: string | null;
  volumeUsd: number;
  tokenAmount: number;
  timestamp: number;
}
export const useTrades = (mint: string | undefined, pool: string | null | undefined) =>
  useQuery({ queryKey: ['trades', pool], queryFn: () => api<{ trades: TradeRow[] }>(`/api/token/${mint}/trades?pool=${pool}`), enabled: !!mint && !!pool, staleTime: 30_000, refetchInterval: 30_000 });

export type { ExecutionResponse };
