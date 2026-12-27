"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Wallet = { id: number; address: string };
type Token = { address: string; symbol: string; name?: string; decimals?: number };
type Session = { id: string; account_address: string; expires_at: string };
type Rule = {
  id: string; session_key_id: string; account_address: string; token_address: string;
  amount_per_execution_raw: string; max_total_raw: string; successful_total_raw: string;
  interval_seconds: number; min_strk_reserve_raw: string; status: string;
  last_status?: string | null; last_error?: string | null;
};
type Run = {
  id: string; rule_id: string; status: string; requested_amount_raw: string;
  actual_sold_raw: string; transaction_hash?: string | null; error_message?: string | null;
};

function parseAmount(value: string, decimals: number): bigint {
  const text = value.trim();
  if (!/^\d+(\.\d*)?$/.test(text)) throw new Error("Enter a valid token amount.");
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > decimals) throw new Error("Too many decimal places.");
  return BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
}
function formatAmount(raw: string, decimals: number): string {
  const value = BigInt(raw);
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").slice(0, 6).replace(/0+$/, "");
  return fraction ? whole.toLocaleString("en-US") + "." + fraction : whole.toLocaleString("en-US");
}
function intervalParts(seconds: number): { value: string; unit: string } {
  if (seconds % 86400 === 0) return { value: String(seconds / 86400), unit: "days" };
  if (seconds % 3600 === 0) return { value: String(seconds / 3600), unit: "hours" };
  if (seconds % 60 === 0) return { value: String(seconds / 60), unit: "minutes" };
  return { value: String(seconds), unit: "seconds" };
}
function formatInterval(seconds: number): string {
  if (seconds % 86400 === 0) return `${seconds / 86400} day${seconds === 86400 ? "" : "s"}`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`;
  if (seconds % 60 === 0) return `${seconds / 60} minute${seconds === 60 ? "" : "s"}`;
  return `${seconds} seconds`;
}
function statusLabel(status: string): string {
  if (status === "queued" || status === "processing" || status === "submitted" || status === "uncertain" || status === "waiting") return "Waiting";
  if (status === "successful" || status === "completed") return "Successful";
  if (status === "failed" || status === "needs_attention") return "Failed";
  if (status === "active") return "Running";
  if (status === "paused") return "Paused";
  if (status === "cancelled") return "Cancelled";
  return status;
}

export default function SmartAccountAutoSell({ wallets, tokens }: { wallets: Wallet[]; tokens: Token[] }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [walletId, setWalletId] = useState("");
  const [tokenAddress, setTokenAddress] = useState("");
  const [amount, setAmount] = useState("100000");
  const [maximum, setMaximum] = useState("4000000");
  const [reserve, setReserve] = useState("1");
  const [interval, setInterval] = useState("1");
  const [intervalUnit, setIntervalUnit] = useState("minutes");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [editingIntervalRule, setEditingIntervalRule] = useState<string | null>(null);
  const [editIntervalValue, setEditIntervalValue] = useState("1");
  const [editIntervalUnit, setEditIntervalUnit] = useState("minutes");
  const automationEnabled = process.env.NEXT_PUBLIC_KUBOFUN_AUTO_TRADE_ENABLED === "true";

  const kubo = useMemo(() => tokens.find((token) => token.symbol.toUpperCase() === "KUBO"), [tokens]);
  const strk = useMemo(() => tokens.find((token) => token.symbol.toUpperCase() === "STRK"), [tokens]);
  const selectedWallet = wallets.find((wallet) => String(wallet.id) === walletId) ?? null;
  const selectedToken = tokens.find((token) => token.address.toLowerCase() === tokenAddress.toLowerCase()) ?? kubo ?? null;

  const load = useCallback(async () => {
    const response = await fetch("/api/portfolio-treasury/auto-trade-rules", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error ?? "Could not load automatic sell rules.");
    setSessions(data.sessions ?? []);
    setRules(data.rules ?? []);
    setRuns(data.runs ?? []);
  }, []);

  useEffect(() => { void load().catch((error) => setMessage(error instanceof Error ? error.message : "Could not load automatic sell rules.")); }, [load]);
  useEffect(() => {
    if (!walletId && wallets.length) setWalletId(String(wallets[0].id));
    if (!tokenAddress && kubo) setTokenAddress(kubo.address);
  }, [walletId, wallets, tokenAddress, kubo]);

  async function createRule() {
    setBusy(true); setMessage("");
    try {
      if (!selectedWallet || !selectedToken || !strk) throw new Error("Choose a wallet and make sure KUBO and STRK are available in the token list.");
      const session = sessions.find((item) => item.account_address.toLowerCase() === selectedWallet.address.toLowerCase());
      if (!session) throw new Error("This wallet is not approved for trading yet. Use “Set up trading access” above, choose this wallet, and approve access with your connected wallet.");
      const decimals = selectedToken.decimals ?? 18;
      const amountRaw = parseAmount(amount, decimals);
      const maximumRaw = parseAmount(maximum, decimals);
      const reserveRaw = parseAmount(reserve, strk.decimals ?? 18);
      if (amountRaw <= 0n || maximumRaw < amountRaw || reserveRaw <= 0n) throw new Error("The total limit must cover at least one sale, and the STRK gas reserve must be greater than zero.");
      const response = await fetch("/api/portfolio-treasury/auto-trade-rules", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionKeyId: session.id, accountAddress: selectedWallet.address,
          tokenAddress: selectedToken.address, amountPerExecutionRaw: amountRaw.toString(),
          maxTotalRaw: maximumRaw.toString(), minStrkReserveRaw: reserveRaw.toString(),
          intervalSeconds: Number(interval) * (intervalUnit === "seconds" ? 1 : intervalUnit === "hours" ? 3600 : intervalUnit === "days" ? 86400 : 60),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error ?? "Could not save the sell rule.");
      setMessage("Saved. This plan is paused and will not sell until automatic selling is switched on and you press Start.");
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save the sell rule."); }
    finally { setBusy(false); }
  }

  async function updateRule(id: string, action: "start" | "pause" | "cancel") {
    if (action === "start" && !automationEnabled) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/portfolio-treasury/auto-trade-rules", {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, action }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error ?? "Could not update this rule.");
      setMessage(action === "start" ? "Automatic selling started." : action === "pause" ? "Automatic selling paused." : "Automatic selling cancelled.");
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not update this rule."); }
    finally { setBusy(false); }
  }

  async function saveInterval(id: string) {
    setBusy(true); setMessage("");
    try {
      const seconds = Number(editIntervalValue) * (editIntervalUnit === "seconds" ? 1 : editIntervalUnit === "hours" ? 3600 : editIntervalUnit === "days" ? 86400 : 60);
      if (!Number.isSafeInteger(seconds) || seconds < 60 || seconds > 2147483647) throw new Error("Choose an interval of at least 1 minute.");
      const response = await fetch("/api/portfolio-treasury/auto-trade-rules", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, action: "set_interval", intervalSeconds: seconds }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error ?? "Could not change the interval.");
      setEditingIntervalRule(null);
      setMessage("The automatic sell interval has been updated.");
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not change the interval."); }
    finally { setBusy(false); }
  }

  return (
    <section className="mt-5 rounded-xl border p-4" style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--foreground)" }}>
      <div>
        <h4 className="text-sm font-bold">Automatic selling</h4>
        <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>Choose a wallet, enter how much KUBO to sell each time, and set the total amount and schedule.</p>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-xs">Choose wallet
          <select value={walletId} onChange={(event) => setWalletId(event.target.value)} className="rounded-lg border p-2 text-sm" style={{ background: "var(--background)", color: "var(--foreground)", borderColor: "var(--border)" }}>
            <option value="">Choose wallet</option>
            {wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>Smart Account {wallet.id}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs">Token you want to sell
          <select value={selectedToken?.address ?? ""} onChange={(event) => setTokenAddress(event.target.value)} className="rounded-lg border p-2 text-sm" style={{ background: "var(--background)", color: "var(--foreground)", borderColor: "var(--border)" }}>
            {tokens.filter((token) => token.symbol.toUpperCase() !== "STRK").map((token) => <option key={token.address} value={token.address}>{token.symbol}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs">Amount to sell each time
          <input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" className="rounded-lg border p-2 text-sm" style={{ background: "var(--background)", color: "var(--foreground)", borderColor: "var(--border)" }} />
        </label>
        <label className="grid gap-1 text-xs">Stop after selling this much
          <input value={maximum} onChange={(event) => setMaximum(event.target.value)} inputMode="decimal" className="rounded-lg border p-2 text-sm" style={{ background: "var(--background)", color: "var(--foreground)", borderColor: "var(--border)" }} />
        </label>
        <label className="grid gap-1 text-xs">How often to sell
          <div className="grid grid-cols-2 gap-2">
            <input value={interval} onChange={(event) => setInterval(event.target.value)} inputMode="numeric" min="1" type="number" className="min-w-0 rounded-lg border p-2 text-sm" style={{ background: "var(--background)", color: "var(--foreground)", borderColor: "var(--border)" }} />
            <select value={intervalUnit} onChange={(event) => setIntervalUnit(event.target.value)} className="min-w-0 rounded-lg border p-2 text-sm" style={{ background: "var(--background)", color: "var(--foreground)", borderColor: "var(--border)" }}>
              <option value="seconds">Seconds</option><option value="minutes">Minutes</option><option value="hours">Hours</option><option value="days">Days</option>
            </select>
          </div>
        </label>
        <label className="grid gap-1 text-xs">Keep this much STRK for fees
          <input value={reserve} onChange={(event) => setReserve(event.target.value)} inputMode="decimal" className="rounded-lg border p-2 text-sm" style={{ background: "var(--background)", color: "var(--foreground)", borderColor: "var(--border)" }} />
        </label>
      </div>
      <p className="mt-2 text-[11px]" style={{ color: "var(--muted)" }}>Example: sell 100,000 KUBO every 1 minute, 3 minutes, 10 minutes or 5 hours. Change the interval whenever you edit the rule. Failed attempts do not count.</p>
      <p className="mt-2 text-[11px]" style={{ color: "var(--muted)" }}>Before automatic selling can run, approve the token, the token you will receive, and the trading pool for this wallet. Keep enough STRK for network fees.</p>
      <button type="button" onClick={() => void createRule()} disabled={busy || !wallets.length || !tokens.length} className="mt-3 rounded-lg border px-4 py-2 text-xs font-bold disabled:opacity-50" style={{ background: "var(--accent)", borderColor: "var(--accent)", color: "#101A2A" }}>
        {busy ? "Saving…" : "Save selling plan"}
      </button>
      {!automationEnabled ? <p className="mt-2 rounded-lg border p-3 text-xs leading-5" style={{ color: "var(--muted)", borderColor: "var(--border)" }}>Automatic selling is currently switched off by KuboFun. You can save your plan, but it will not place sales yet. Your wallet and funds are safe.</p> : null}
      {selectedWallet ? <p className="mt-2 text-xs" style={{ color: "var(--muted)" }}>Trading access: {sessions.some((item) => item.account_address.toLowerCase() === selectedWallet.address.toLowerCase()) ? "Approved" : "Not approved for this wallet yet"}.</p> : null}
      {selectedWallet && !sessions.some((item) => item.account_address.toLowerCase() === selectedWallet.address.toLowerCase()) ? <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>Use “Set up trading access” above and approve this wallet with your connected wallet.</p> : null}
      {message ? <p className="mt-3 text-xs" style={{ color: "var(--muted)" }}>{message}</p> : null}

      <div className="mt-5 grid gap-3">
        {rules.map((rule) => {
          const token = tokens.find((item) => item.address.toLowerCase() === rule.token_address.toLowerCase());
          const decimals = token?.decimals ?? 18;
          const latest = runs.find((run) => run.rule_id === rule.id);
          return (
            <article key={rule.id} className="rounded-lg border p-3" style={{ borderColor: "var(--border)", background: "var(--background)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">Smart Account {wallets.find((item) => item.address.toLowerCase() === rule.account_address.toLowerCase())?.id ?? "—"} · {token?.symbol ?? "Token"}</p>
                <span className="rounded-full border px-2 py-1 text-[10px] font-semibold" style={{ borderColor: "var(--border)", color: "var(--accent)" }}>{statusLabel(rule.status)}</span>
              </div>
              <p className="mt-2 text-xs" style={{ color: "var(--muted)" }}>
                {formatAmount(rule.amount_per_execution_raw, decimals)} every {formatInterval(rule.interval_seconds)} · limit {formatAmount(rule.max_total_raw, decimals)} · sold {formatAmount(rule.successful_total_raw, decimals)}
              </p>
              {latest ? <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>Last attempt: {statusLabel(latest.status)}{latest.error_message ? " · " + latest.error_message : ""}</p> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {rule.status === "paused" ? <button type="button" disabled={busy || !automationEnabled} onClick={() => void updateRule(rule.id, "start")} className="rounded-lg border px-3 py-1.5 text-xs disabled:opacity-40" style={{ borderColor: "var(--border)" }}>Start</button> : null}
                {rule.status === "active" ? <button type="button" disabled={busy} onClick={() => void updateRule(rule.id, "pause")} className="rounded-lg border px-3 py-1.5 text-xs" style={{ borderColor: "var(--border)" }}>Pause</button> : null}
                {!["completed","cancelled"].includes(rule.status) ? <button type="button" disabled={busy} onClick={() => void updateRule(rule.id, "cancel")} className="rounded-lg border px-3 py-1.5 text-xs" style={{ borderColor: "var(--border)" }}>Cancel</button> : null}
                {!["completed","cancelled"].includes(rule.status) ? <button type="button" disabled={busy} onClick={() => { const parts = intervalParts(rule.interval_seconds); setEditIntervalValue(parts.value); setEditIntervalUnit(parts.unit); setEditingIntervalRule(editingIntervalRule === rule.id ? null : rule.id); }} className="rounded-lg border px-3 py-1.5 text-xs" style={{ borderColor: "var(--border)" }}>Change interval</button> : null}
              </div>
              {editingIntervalRule === rule.id ? <div className="mt-3 flex flex-wrap items-center gap-2">
                <input type="number" min="1" value={editIntervalValue} onChange={(event) => setEditIntervalValue(event.target.value)} className="w-24 rounded-lg border p-2 text-xs" style={{ background: "var(--surface)", color: "var(--foreground)", borderColor: "var(--border)" }} />
                <select value={editIntervalUnit} onChange={(event) => setEditIntervalUnit(event.target.value)} className="rounded-lg border p-2 text-xs" style={{ background: "var(--surface)", color: "var(--foreground)", borderColor: "var(--border)" }}>
                  <option value="seconds">Seconds</option><option value="minutes">Minutes</option><option value="hours">Hours</option><option value="days">Days</option>
                </select>
                <button type="button" disabled={busy} onClick={() => void saveInterval(rule.id)} className="rounded-lg border px-3 py-2 text-xs disabled:opacity-50" style={{ borderColor: "var(--border)" }}>Save interval</button>
              </div> : null}
            </article>
          );
        })}
        {!rules.length ? <p className="text-xs" style={{ color: "var(--muted)" }}>No automatic sell rules yet.</p> : null}
      </div>
    </section>
  );
}
