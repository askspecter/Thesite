// Koneksi dompet (EIP-6963 / window.ethereum). Kunci privat tidak pernah keluar dari dompet Anda.
import { createWalletClient, custom, formatEther, formatUnits, numberToHex, type Address, type EIP1193Provider, type WalletClient } from 'viem';
import { CHAIN, DEFAULT_RPC, EXPLORER } from './config';
import { client } from './rpc';
import { ix, ERC20_ABI, tokenStats } from './indexer';
import { myTokens } from './store';

export interface WalletInfo { uuid: string; name: string; icon: string; rdns: string }
interface Detail { info: WalletInfo; provider: EIP1193Provider }

export const wallet = {
  address: '',
  chainId: 0,
  eth: 0,
  providers: [] as Detail[],
  current: null as Detail | null,
  balances: new Map<string, number>(),
  raw: new Map<string, bigint>(),
  ethRaw: 0n,
};

const subs = new Set<() => void>();
export function onWallet(f: () => void) { subs.add(f); }
const emit = () => subs.forEach((f) => f());

export function discover() {
  window.addEventListener('eip6963:announceProvider', ((e: CustomEvent<Detail>) => {
    if (!wallet.providers.some((p) => p.info.uuid === e.detail.info.uuid)) { wallet.providers.push(e.detail); emit(); }
  }) as EventListener);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  setTimeout(() => {
    const eth = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
    if (eth && !wallet.providers.length) {
      wallet.providers.push({ info: { uuid: 'injected', name: 'Dompet browser', icon: '', rdns: 'injected' }, provider: eth });
      emit();
    }
    void autoReconnect();
  }, 400);
}

async function autoReconnect() {
  const last = localStorage.getItem('arus:wallet');
  const d = wallet.providers.find((p) => p.info.rdns === last);
  if (!d) return;
  try {
    const acc = (await d.provider.request({ method: 'eth_accounts' })) as string[];
    if (acc[0]) await attach(d, acc[0]);
  } catch { /* abaikan */ }
}

async function attach(d: Detail, account: string) {
  wallet.current = d; wallet.address = account.toLowerCase();
  wallet.chainId = Number(await d.provider.request({ method: 'eth_chainId' }));
  localStorage.setItem('arus:wallet', d.info.rdns);
  d.provider.on?.('accountsChanged', (a: string[]) => { wallet.address = (a[0] || '').toLowerCase(); wallet.balances.clear(); wallet.raw.clear(); emit(); void refreshBalances(); });
  d.provider.on?.('chainChanged', (c: string) => { wallet.chainId = Number(c); emit(); });
  emit();
  void refreshBalances();
}

export async function connect(d: Detail) {
  const acc = (await d.provider.request({ method: 'eth_requestAccounts' })) as string[];
  if (!acc[0]) throw new Error('Tidak ada akun yang dipilih');
  await attach(d, acc[0]);
  await ensureChain();
}

export function disconnect() {
  wallet.current = null; wallet.address = ''; wallet.balances.clear(); wallet.raw.clear(); wallet.eth = 0;
  localStorage.removeItem('arus:wallet'); emit();
}

export async function ensureChain() {
  const p = wallet.current?.provider; if (!p) throw new Error('Dompet belum terhubung');
  if (wallet.chainId === CHAIN.id) return;
  const chainId = numberToHex(CHAIN.id);
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  } catch (e) {
    const code = (e as { code?: number; data?: { originalError?: { code?: number } } }).code ?? (e as { data?: { originalError?: { code?: number } } }).data?.originalError?.code;
    if (code !== 4902 && !/unrecognized|not added|unknown chain/i.test(String((e as Error).message))) throw e;
    await p.request({
      method: 'wallet_addEthereumChain',
      params: [{ chainId, chainName: CHAIN.name, nativeCurrency: CHAIN.nativeCurrency, rpcUrls: [DEFAULT_RPC], blockExplorerUrls: [EXPLORER] }],
    });
  }
  wallet.chainId = Number(await p.request({ method: 'eth_chainId' }));
  emit();
  if (wallet.chainId !== CHAIN.id) throw new Error('Silakan pindah ke jaringan Robinhood Chain di dompet Anda');
}

export function walletClient(): WalletClient {
  if (!wallet.current || !wallet.address) throw new Error('Dompet belum terhubung');
  return createWalletClient({ account: wallet.address as Address, chain: CHAIN, transport: custom(wallet.current.provider) });
}

let busy = false;
export async function refreshBalances() {
  if (!wallet.address || busy) return;
  busy = true;
  try {
    const c = client();
    const owner = wallet.address as Address;
    const mine = new Set<string>(myTokens);
    for (const s of ix.swaps) if (s.trader === wallet.address) mine.add(s.token);
    const top = [...tokenStats().values()].sort((a, b) => b.vol - a.vol).slice(0, 300).map((t) => t.token.addr);
    const list = [...new Set([...mine, ...top])].filter((t) => ix.tokens.has(t));
    const [eth, res] = await Promise.all([
      c.getBalance({ address: owner }),
      c.multicall({ contracts: list.map((t) => ({ address: t as Address, abi: ERC20_ABI, functionName: 'balanceOf' as const, args: [owner] as const })), allowFailure: true }),
    ]);
    wallet.ethRaw = eth; wallet.eth = Number(formatEther(eth));
    list.forEach((t, i) => {
      const r = res[i];
      if (r.status === 'success' && (r.result as bigint) > 0n) {
        wallet.raw.set(t, r.result as bigint);
        wallet.balances.set(t, Number(formatUnits(r.result as bigint, ix.tokens.get(t)!.decimals)));
      } else { wallet.raw.delete(t); wallet.balances.delete(t); }
    });
    emit();
  } catch { /* coba lagi nanti */ } finally { busy = false; }
}
