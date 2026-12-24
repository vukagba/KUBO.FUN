 "use client";

import { useEffect, useState } from "react";

type ActivityItem = {
  type: string;
  walletId: number;
  block: number;
  transactionHash: string;
  token?: string;
  amount?: string;
  wallet?: string;
  inputToken?: string;
  outputToken?: string;
  grossInput?: string;
  fee?: string;
  netInput?: string;
  outputReceived?: string;
};

type ActivityResponse = {
  events?: ActivityItem[];
  hasMore?: boolean;
  error?: string;
};

function short(value?: string) {
  if (!value) return "—";
  return value.length > 18 ? `${value.slice(0, 10)}…${value.slice(-6)}` : value;
}

export default function PortfolioActivity({ owner, walletId }: { owner: string; walletId?: number }) {
  const [events, setEvents] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    let active = true;

    if (!owner) {
      setEvents([]);
      setError("Connect your wallet to view activity.");
      return () => { active = false; };
    }

    setLoading(true);
    setError("");

    fetch(`/api/portfolio-treasury/activity?owner=${encodeURIComponent(owner)}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const data = await response.json() as ActivityResponse;
        if (!response.ok) throw new Error(data.error || "Activity could not be loaded.");
        return data;
      })
      .then((data) => {
        if (!active) return;
        setEvents(data.events ?? []);
        setHasMore(Boolean(data.hasMore));
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setError(reason instanceof Error ? reason.message : "Activity could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [owner]);

  const visibleEvents = walletId === undefined
    ? events
    : events.filter((event) => event.walletId === walletId);

  return (
    <div className="mt-5 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-base font-semibold text-white">{walletId === undefined ? "On-chain activity" : `Wallet #${walletId} activity`}</h3>
        <span className="text-xs text-slate-400">Starknet Mainnet</span>
      </div>

      {loading && <p className="text-sm text-slate-400">Loading confirmed activity…</p>}
      {error && <p className="rounded-xl border border-red-400/20 bg-red-400/5 p-4 text-sm text-red-200">{error}</p>}

      {!loading && !error && visibleEvents.length === 0 && (
        <p className="rounded-xl border border-white/10 p-4 text-sm text-slate-400">
          No confirmed activity was found for this wallet yet.
        </p>
      )}

      {visibleEvents.map((event) => (
        <article
          key={`${event.transactionHash}-${event.walletId}-${event.type}`}
          className="rounded-xl border border-white/10 bg-[#0B1525] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-white">{event.type}</p>
            <span className="text-xs text-slate-400">Wallet #{event.walletId} · Block {event.block}</span>
          </div>

          {event.type === "Trade" ? (
            <div className="mt-2 space-y-1 text-sm text-slate-300">
              <p>Input: {event.grossInput} raw units ({short(event.inputToken)})</p>
              <p>Output: {event.outputReceived} raw units ({short(event.outputToken)})</p>
              <p>Service fee: {event.fee} raw units</p>
            </div>
          ) : event.type === "Wallet created" ? (
            <p className="mt-2 break-all text-sm text-slate-300">{event.wallet}</p>
          ) : (
            <p className="mt-2 break-all text-sm text-slate-300">
              {event.amount} raw units · {short(event.token)}
            </p>
          )}

          <a
            className="mt-3 inline-block text-xs font-semibold text-[#D6B66C] underline"
            href={`https://voyager.online/tx/${event.transactionHash}`}
            target="_blank"
            rel="noreferrer"
          >
            View transaction on Voyager
          </a>
        </article>
      ))}

      {hasMore && (
        <p className="text-xs text-slate-400">
          Showing the latest retrieved events. Older history is available in Voyager.
        </p>
      )}
    </div>
  );
}
