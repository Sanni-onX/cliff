import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface AppConfig {
  explorerBaseUrl: string;
  publicAppUrl: string;
}

let current: AppConfig = { explorerBaseUrl: 'https://solscan.io', publicAppUrl: location.origin };

export function useConfig() {
  const q = useQuery({ queryKey: ['config'], queryFn: () => api<AppConfig>('/api/config'), staleTime: Infinity });
  if (q.data) current = q.data;
  return current;
}

export const explorerTx = (sig: string) => `${current.explorerBaseUrl.replace(/\/$/, '')}/tx/${sig}`;
export const explorerAccount = (a: string) => `${current.explorerBaseUrl.replace(/\/$/, '')}/account/${a}`;
