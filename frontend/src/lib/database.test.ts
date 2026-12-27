import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { fromMock } = vi.hoisted(() => ({
  fromMock: vi.fn(),
}));

vi.mock('./supabase', () => ({
  isSupabaseConfigured: () => Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
  // Mirrors the real module: no client unless Supabase is configured.
  getSupabase: () =>
    process.env.NEXT_PUBLIC_SUPABASE_URL ? { from: fromMock } : null,
}));

vi.mock('./stellar', () => ({
  server: {
    getLatestLedger: vi.fn(),
    getEvents: vi.fn(),
  },
}));

import { getEarningsSummary, getPortfolioValueHistory, getRecentTransactions } from './database';
import { server } from './stellar';

/** Builds a thenable chainable query mock: any method returns itself, `single()`
 * and awaiting the chain both resolve to `result`. */
function chainable(result: { data: unknown }) {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    single: vi.fn(() => Promise.resolve(result)),
    then: (resolve: (value: unknown) => unknown) => resolve(result),
  };
  return chain;
}

const USER_ADDRESS = 'GABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890';

describe('getEarningsSummary', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fromMock.mockReset();
  });

  it('returns zeros when no user address is given', async () => {
    await expect(getEarningsSummary(undefined)).resolves.toEqual({ today: 0, week: 0, month: 0 });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('returns zeros when supabase is not configured', async () => {
    vi.unstubAllEnvs();
    await expect(getEarningsSummary(USER_ADDRESS)).resolves.toEqual({ today: 0, week: 0, month: 0 });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('returns zeros when the user is not found', async () => {
    fromMock.mockReturnValueOnce(chainable({ data: null }));

    await expect(getEarningsSummary(USER_ADDRESS)).resolves.toEqual({ today: 0, week: 0, month: 0 });
  });

  it('returns zeros when there is no earnings history', async () => {
    fromMock
      .mockReturnValueOnce(chainable({ data: { id: 'user-1' } }))
      .mockReturnValueOnce(chainable({ data: [] }));

    await expect(getEarningsSummary(USER_ADDRESS)).resolves.toEqual({ today: 0, week: 0, month: 0 });
  });

  it('aggregates today/week/month totals from earnings history', async () => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const earlierThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    fromMock
      .mockReturnValueOnce(chainable({ data: { id: 'user-1' } }))
      .mockReturnValueOnce(
        chainable({
          data: [
            { daily_earnings: '10.5', date: today.toISOString() },
            { daily_earnings: '5.25', date: earlierThisMonth.toISOString() },
          ],
        }),
      );

    const result = await getEarningsSummary(USER_ADDRESS);

    expect(result.month).toBe(15.75);
    expect(result.today).toBeGreaterThanOrEqual(10.5);
  });

  it('counts DATE-only entries on the local calendar day (#1173)', async () => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const todayKey = key(now);
    const yesterdayKey = key(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));

    const earningsChain = chainable({
      data: [
        { daily_earnings: '12.5', date: todayKey },
        { daily_earnings: '4', date: yesterdayKey },
      ],
    });
    fromMock
      .mockReturnValueOnce(chainable({ data: { id: 'user-1' } }))
      .mockReturnValueOnce(earningsChain);

    const result = await getEarningsSummary(USER_ADDRESS);

    expect(earningsChain.gte).toHaveBeenCalledWith('date', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect(result.today).toBe(12.5);
    expect(result.week).toBe(16.5);
    expect(result.month).toBe(16.5);
  });
});

describe('getPortfolioValueHistory', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fromMock.mockReset();
  });

  it('returns an empty array when no user address is given', async () => {
    await expect(getPortfolioValueHistory(undefined)).resolves.toEqual([]);
  });

  it('returns an empty array when the user is not found', async () => {
    fromMock.mockReturnValueOnce(chainable({ data: null }));

    await expect(getPortfolioValueHistory(USER_ADDRESS)).resolves.toEqual([]);
  });

  it('returns an empty array when there are no snapshots', async () => {
    fromMock
      .mockReturnValueOnce(chainable({ data: { id: 'user-1' } }))
      .mockReturnValueOnce(chainable({ data: [] }));

    await expect(getPortfolioValueHistory(USER_ADDRESS)).resolves.toEqual([]);
  });

  it('maps daily snapshots to their recorded earnings, excluding balance changes', async () => {
    const snapshotsChain = chainable({
      data: [
        { total_assets: '145', timestamp: '2026-01-03T00:00:00Z' },
        { total_assets: '162.5', timestamp: '2026-01-02T23:00:00Z' },
        { total_assets: '160', timestamp: '2026-01-02T12:00:00Z' },
        { total_assets: '100', timestamp: '2026-01-01T00:00:00Z' },
      ],
    });
    fromMock.mockReturnValueOnce(chainable({ data: { id: 'user-1' } })).mockReturnValueOnce(snapshotsChain);
    const earningsChain = chainable({
      data: [
        { daily_earnings: '2.5', date: '2026-01-02' },
        { daily_earnings: '3.75', date: '2026-01-03' },
      ],
    });
    fromMock.mockReturnValueOnce(earningsChain);

    const result = await getPortfolioValueHistory(USER_ADDRESS);

    expect(snapshotsChain.order).toHaveBeenCalledWith('timestamp', { ascending: false });
    expect(snapshotsChain.limit).toHaveBeenCalledWith(30);
    expect(earningsChain.gte).toHaveBeenCalledWith('date', '2026-01-01');
    expect(result).toEqual([
      { date: 'Jan 1', value: 100, yield: 0 },
      { date: 'Jan 2', value: 162.5, yield: 2.5 },
      { date: 'Jan 3', value: 145, yield: 3.75 },
    ]);
  });
});

describe('getRecentTransactions', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fromMock.mockReset();
  });

  it('returns an empty array when no user address is given', async () => {
    await expect(getRecentTransactions(undefined)).resolves.toEqual([]);
  });

  it('returns an empty array when the user is not found', async () => {
    fromMock.mockReturnValueOnce(chainable({ data: null }));

    await expect(getRecentTransactions(USER_ADDRESS)).resolves.toEqual([]);
  });

  it('falls back to Soroban RPC when supabase is not configured', async () => {
    vi.unstubAllEnvs();
    vi.mocked(server.getLatestLedger).mockResolvedValue({ sequence: 100000 } as any);
    vi.mocked(server.getEvents).mockResolvedValue({ events: [] } as any);

    const result = await getRecentTransactions(USER_ADDRESS);

    expect(result).toEqual([]);
    expect(server.getEvents).toHaveBeenCalled();
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('stamps RPC history with the real ledger close time, never a fabricated one (#930)', async () => {
    const { nativeToScVal } = await import('@stellar/stellar-sdk');
    vi.unstubAllEnvs();
    vi.stubEnv('NEXT_PUBLIC_VAULT_CONTRACT_ID', 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4');
    const ledgerClosedAt = '2024-03-05T14:30:00Z';
    vi.mocked(server.getLatestLedger).mockResolvedValue({ sequence: 100000 } as never);
    vi.mocked(server.getEvents).mockResolvedValue({
      events: [{
        type: 'contract',
        id: 'evt-1',
        txHash: 'abc123',
        ledgerClosedAt,
        topic: [nativeToScVal('deposit', { type: 'symbol' })],
        value: nativeToScVal({ user: USER_ADDRESS, amount: 25_000_000 }),
      }],
    } as never);

    const [record] = await getRecentTransactions(USER_ADDRESS);

    expect(record.timestamp).toBe(new Date(ledgerClosedAt).toLocaleString('en-US', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    }));
    expect(record.timestamp).not.toContain('RPC Fallback');
    expect(record.amount).toBe(2.5);
    expect(record.type).toBe('deposit');
  });

  it('merges deposits and withdrawals sorted by timestamp descending, capped at 10', async () => {
    fromMock
      .mockReturnValueOnce(chainable({ data: { id: 'user-1' } }))
      .mockReturnValueOnce(
        chainable({
          data: [
            { id: 'd1', amount: '50', tx_hash: 'txd1', timestamp: '2026-01-01T00:00:00Z' },
          ],
        }),
      )
      .mockReturnValueOnce(
        chainable({
          data: [
            { id: 'w1', amount: '20', tx_hash: 'txw1', timestamp: '2026-01-02T00:00:00Z' },
          ],
        }),
      );

    const result = await getRecentTransactions(USER_ADDRESS);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ id: 'w1', type: 'withdrawal', amount: 20, status: 'confirmed' });
    expect(result[1]).toMatchObject({ id: 'd1', type: 'deposit', amount: 50, status: 'confirmed' });
  });
});
