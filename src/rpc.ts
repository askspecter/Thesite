import { createPublicClient, http, type PublicClient } from 'viem';
import { CHAIN } from './config';
import { settings } from './store';

let pc: PublicClient | null = null;
let txc: PublicClient | null = null;

/** Klien baca. Multicall menggabungkan banyak eth_call menjadi satu permintaan. */
export function client(): PublicClient {
  if (!pc) {
    pc = createPublicClient({
      chain: CHAIN,
      transport: http(settings.rpc, { retryCount: 6, retryDelay: 500, timeout: 30_000 }),
      batch: { multicall: { batchSize: 8192, wait: 20 } },
    }) as PublicClient;
  }
  return pc;
}

/** Klien dengan JSON-RPC batch untuk mengambil banyak transaksi sekaligus. */
export function txClient(): PublicClient {
  if (!txc) {
    txc = createPublicClient({
      chain: CHAIN,
      transport: http(settings.rpc, { retryCount: 6, retryDelay: 700, timeout: 30_000, batch: { batchSize: 50, wait: 10 } }),
    }) as PublicClient;
  }
  return txc;
}

export function resetClients() { pc = null; txc = null; }

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
