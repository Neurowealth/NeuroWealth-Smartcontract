import { supabase } from "./supabase";
import { publicConfig } from "./config";
import { server } from "./stellar";
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { getBrowserTestHarness } from "./browserTestHarness";
import { logger } from "./logger";

export interface EarningsSummary {
  today: number;
  week: number;
  month: number;
}

export interface ChartDataPoint {
  date: string;
  value: number;
  yield: number;
}

export interface TransactionRecord {
  id: string;
  type: "deposit" | "withdrawal" | "rebalance";
  amount: number;
  asset?: string;
  txHash: string;
  timestamp: string;
  status: "confirmed" | "pending";
}

export async function getEarningsSummary(
  userAddress?: string,
): Promise<EarningsSummary> {
  if (getBrowserTestHarness()) return { today: 0, week: 0, month: 0 };
  if (!userAddress || !supabaseUrl()) return { today: 0, week: 0, month: 0 };
  if (!supabase) return { today: 0, week: 0, month: 0 };

  const { data: user } = await supabase
    .from("users")
    .select("id")
    .eq("stellar_address", userAddress)
    .single();

  if (!user) return { today: 0, week: 0, month: 0 };

  const now = new Date();
  const todayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).toISOString();
  const weekStart = new Date(
    now.getTime() - 7 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const thirtyDaysStart = new Date(
    now.getTime() - 30 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { data: earnings } = await supabase
    .from("earnings_history")
    .select("daily_earnings, date")
    .eq("user_id", user.id)
    .gte("date", thirtyDaysStart.split("T")[0])
    .order("date", { ascending: false });

  if (!earnings || earnings.length === 0)
    return { today: 0, week: 0, month: 0 };

  let today = 0;
  let week = 0;
  let month = 0;

  for (const entry of earnings) {
    const amount = parseFloat(String(entry.daily_earnings));
    const entryDate = new Date(entry.date);
    month += amount;
    if (entryDate >= new Date(weekStart)) week += amount;
    if (entryDate >= new Date(todayStart)) today += amount;
  }

  return {
    today: Number(today.toFixed(2)),
    week: Number(week.toFixed(2)),
    month: Number(month.toFixed(2)),
  };
}

export async function getPortfolioValueHistory(
  userAddress?: string,
): Promise<ChartDataPoint[]> {
  if (getBrowserTestHarness()) return [];
  if (!userAddress || !supabaseUrl()) return [];
  if (!supabase) return [];

  const { data: user } = await supabase
    .from("users")
    .select("id")
    .eq("stellar_address", userAddress)
    .single();

  if (!user) return [];

  const { data: snapshots } = await supabase
    .from("yield_snapshots")
    .select("total_assets, timestamp")
    .eq("user_id", user.id)
    .order("timestamp", { ascending: false })
    .limit(30);

  if (!snapshots || snapshots.length === 0) return [];

  const snapshotsByDate = new Map<string, (typeof snapshots)[number]>();
  for (const snapshot of snapshots) {
    const date = new Date(snapshot.timestamp).toISOString().slice(0, 10);
    const existing = snapshotsByDate.get(date);
    if (!existing || snapshot.timestamp > existing.timestamp) {
      snapshotsByDate.set(date, snapshot);
    }
  }

  const firstSnapshotDate = [...snapshotsByDate.keys()].sort()[0];
  if (!firstSnapshotDate) return [];

  const { data: earnings } = await supabase
    .from("earnings_history")
    .select("daily_earnings, date")
    .eq("user_id", user.id)
    .gte("date", firstSnapshotDate)
    .order("date", { ascending: true });

  const earningsByDate = new Map<string, number>();
  for (const entry of earnings ?? []) {
    earningsByDate.set(
      entry.date,
      parseFloat(String(entry.daily_earnings)),
    );
  }

  return Array.from(snapshotsByDate.entries())
    .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
    .map(([dateKey, snapshot]) => {
      const assets = parseFloat(String(snapshot.total_assets));
      const date = new Date(snapshot.timestamp);
      const label = `${date.toLocaleString("en-US", { month: "short", timeZone: "UTC" })} ${date.getUTCDate()}`;
      const yieldVal = Number((earningsByDate.get(dateKey) ?? 0).toFixed(2));
      return { date: label, value: Number(assets.toFixed(2)), yield: yieldVal };
    });
}

export async function getRecentTransactions(
  userAddress?: string,
): Promise<TransactionRecord[]> {
  if (!userAddress) return [];
  if (getBrowserTestHarness()) return [];

  if (!supabaseUrl() || !supabase) {
    return getRecentTransactionsFromRpc(userAddress);
  }

  const { data: user } = await supabase
    .from("users")
    .select("id")
    .eq("stellar_address", userAddress)
    .single();

  if (!user) return [];

  const [depositsRes, withdrawalsRes] = await Promise.all([
    supabase
      .from("deposits")
      .select("id, amount, tx_hash, timestamp")
      .eq("user_id", user.id)
      .order("timestamp", { ascending: false })
      .limit(10),
    supabase
      .from("withdrawals")
      .select("id, amount, tx_hash, timestamp")
      .eq("user_id", user.id)
      .order("timestamp", { ascending: false })
      .limit(10),
  ]);

  const deposits = (depositsRes.data || []).map((d) => ({
    id: d.id,
    type: "deposit" as const,
    amount: parseFloat(String(d.amount)),
    txHash: d.tx_hash,
    timestamp: new Date(d.timestamp).toLocaleString("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }),
    status: "confirmed" as const,
  }));

  const withdrawals = (withdrawalsRes.data || []).map((w) => ({
    id: w.id,
    type: "withdrawal" as const,
    amount: parseFloat(String(w.amount)),
    txHash: w.tx_hash,
    timestamp: new Date(w.timestamp).toLocaleString("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }),
    status: "confirmed" as const,
  }));

  return [...deposits, ...withdrawals]
    .sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    )
    .slice(0, 10);
}

function supabaseUrl(): boolean {
  return !!publicConfig.supabaseUrl;
}

/**
 * Reads recent deposit/withdraw history straight from Soroban RPC contract
 * events when Supabase is not configured. Every field comes from chain data.
 */
async function getRecentTransactionsFromRpc(
  userAddress: string,
): Promise<TransactionRecord[]> {
  try {
    const contractId = publicConfig.vaultContractId;
    if (!contractId) return [];

    const latestLedger = await server.getLatestLedger();
    const startLedger = Math.max(1, latestLedger.sequence - 10000); // look back ~10000 ledgers

    const request: Parameters<typeof server.getEvents>[0] = {
      startLedger,
      filters: [{ type: "contract", contractIds: [contractId] }],
      limit: 100,
    };

    const response = await server.getEvents(request);

    const records: TransactionRecord[] = [];

    for (const event of response.events) {
      if (event.type !== "contract") continue;

      const topic1 = event.topic[0];
      if (!topic1) continue;

      let eventType = "";
      try {
        const nativeTopic = scValToNative(topic1);
        if (nativeTopic === "deposit" || nativeTopic === "withdraw") {
          eventType = nativeTopic;
        } else {
          continue;
        }
      } catch (_e) {
        continue;
      }

      try {
        const val = event.value;
        const decoded = scValToNative(val);
        // decode event structure { caller, amount, ... } or similar depending on contract
        // assuming standard map or struct where 'amount' and 'user' exist

        let amount = 0;
        let user = "";
        if (typeof decoded === "object" && decoded !== null) {
          if ("amount" in decoded) amount = Number(decoded.amount) / 1e7;
          if ("user" in decoded) user = String(decoded.user);
          if ("caller" in decoded) user = String(decoded.caller);
          // if array format: [user, amount]
          if (Array.isArray(decoded) && decoded.length >= 2) {
            user = String(decoded[0]);
            amount = Number(decoded[1]) / 1e7;
          }
        }

        if (user !== userAddress) continue;

        records.push({
          id: event.id,
          type: eventType === "deposit" ? "deposit" : "withdrawal",
          amount: amount || 0,
          txHash: event.txHash,
          // The ledger close time is when the event actually happened on chain.
          timestamp: new Date(event.ledgerClosedAt).toLocaleString("en-US", {
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          }),
          status: "confirmed",
        });
      } catch (_e) {
        // ignore parsing errors
      }
    }

    return records.reverse().slice(0, 10);
  } catch (error) {
    logger.warn("Failed to fetch fallback transactions from RPC", error);
    return [];
  }
}
