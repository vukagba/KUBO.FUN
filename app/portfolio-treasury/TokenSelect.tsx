"use client";

import { useMemo, useState } from "react";

export type TokenSelectOption = {
  address: string;
  name: string;
  symbol: string;
  logo_url?: string | null;
  logoUrl?: string | null;
};

function logoFor(token: TokenSelectOption) {
  if (token.symbol.toUpperCase() === "KUBO") return token.logo_url || token.logoUrl || "/kubofun-logo-transparent.png";
  if (token.symbol.toUpperCase() === "STRK") return token.logo_url || token.logoUrl || "https://imagedelivery.net/0xPAQaDtnQhBs8IzYRIlNg/1b126320-367c-48ed-cf5a-ba7580e49600/logo";
  return token.logo_url || token.logoUrl || "";
}

function TokenLogo({ token, size = "h-8 w-8" }: { token: TokenSelectOption; size?: string }) {
  const src = logoFor(token);
  return (
    <span className={`relative flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-[#26364B] text-[10px] font-bold text-[#E5C77E]`}>
      <span>{token.symbol.slice(0, 3)}</span>
      {src && <img src={src} alt={`${token.symbol} logo`} className="absolute inset-0 h-full w-full rounded-full object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
    </span>
  );
}

export default function TokenSelect({
  tokens,
  value,
  onChange,
  label,
  disabled = false,
  placeholder = "Choose token",
  excludeAddress,
}: {
  tokens: TokenSelectOption[];
  value: string;
  onChange: (address: string) => void;
  label: string;
  disabled?: boolean;
  placeholder?: string;
  excludeAddress?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = tokens.find((token) => token.address.toLowerCase() === value.toLowerCase()) ?? null;
  const options = useMemo(() => {
    const query = search.trim().toLowerCase();
    return tokens.filter((token) => {
      if (excludeAddress && token.address.toLowerCase() === excludeAddress.toLowerCase()) return false;
      return !query || [token.name, token.symbol, token.address].some((field) => field.toLowerCase().includes(query));
    });
  }, [tokens, search, excludeAddress]);



  return (
    <div className="kubofun-token-select relative">
      <span className="mb-2 block text-xs font-semibold text-slate-400">{label}</span>
      <button type="button" disabled={disabled} onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-[#0B1525] px-3 py-3 text-left text-sm text-white outline-none hover:border-[#C7A45A]/50 focus:border-[#C7A45A]/60 disabled:opacity-50">
        {selected ? <TokenLogo token={selected} /> : <span className="h-8 w-8 rounded-full border border-white/10 bg-[#26364B]" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{selected ? selected.symbol : placeholder}</span>
          <span className="block truncate text-[11px] text-slate-500">{selected ? selected.name : "Select from supported tokens"}</span>
        </span>
        <span className="text-slate-400">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="absolute z-50 mt-2 max-h-80 w-full overflow-hidden rounded-xl border border-white/15 bg-[#101A2A] shadow-2xl">
          <div className="border-b border-white/10 p-2">
            <input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, symbol or address"
              className="w-full rounded-lg border border-white/10 bg-[#0B1525] px-3 py-2.5 text-xs text-white outline-none focus:border-[#C7A45A]/60" />
          </div>
          <div className="max-h-64 overflow-y-auto p-1">
            {options.map((token) => (
              <button type="button" key={token.address} onClick={() => { onChange(token.address); setOpen(false); setSearch(""); }}
                className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-white/[0.06] ${selected?.address.toLowerCase() === token.address.toLowerCase() ? "bg-[#C7A45A]/10" : ""}`}>
                <TokenLogo token={token} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-white">{token.symbol} · {token.name}</span>
                  <span className="block truncate font-mono text-[10px] text-slate-500">{token.address}</span>
                </span>
                {selected?.address.toLowerCase() === token.address.toLowerCase() && <span className="text-xs text-[#E5C77E]">Selected</span>}
              </button>
            ))}
            {!options.length && <p className="px-3 py-5 text-center text-xs text-slate-500">No matching tokens.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
