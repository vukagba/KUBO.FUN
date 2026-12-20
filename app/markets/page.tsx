"use client";

import { useState } from "react";
import ExploreMarkets from "@/app/components/ExploreMarkets";
import ExploreLaunches from "@/app/components/ExploreLaunches";

type ExploreTab = "markets" | "discover" | "new";

export default function ExplorePage() {
  const [tab, setTab] = useState<ExploreTab>("markets");

  return (
    <div className="kubofun-explore-shell min-h-screen bg-[#101A2A] text-white">
      <div className="mx-auto max-w-[1500px] px-4 pt-7 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#E4C77F]">
              Starknet ecosystem
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
              Explore
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              Discover Starknet markets and verified KuboFun launches.
            </p>
          </div>

          <div className="flex w-fit rounded-xl border border-white/10 bg-[#17263A]/[0.04] p-1">
            <button
              type="button"
              onClick={() => setTab("markets")}
              className={`rounded-lg px-5 py-2.5 text-sm font-semibold transition ${
                tab === "markets"
                  ? "bg-[#D8B66C] text-[#101A2A] shadow-lg shadow-[#0D192A]/40"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              All Markets
            </button>
            <button
              type="button"
              onClick={() => setTab("discover")}
              className={`rounded-lg px-5 py-2.5 text-sm font-semibold transition ${
                tab === "discover"
                  ? "bg-[#D8B66C] text-[#101A2A] shadow-lg shadow-[#0D192A]/40"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Discover
            </button>
            <button
              type="button"
              onClick={() => setTab("new")}
              className={`rounded-lg px-5 py-2.5 text-sm font-semibold transition ${
                tab === "new"
                  ? "bg-[#D8B66C] text-[#101A2A] shadow-lg shadow-[#0D192A]/40"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Newly Launched
            </button>
          </div>
        </div>
      </div>

      {tab === "markets" ? (
        <ExploreMarkets />
      ) : tab === "discover" ? (
        <ExploreLaunches />
      ) : (
        <ExploreMarkets initialView="new" />
      )}
    </div>
  );
}
