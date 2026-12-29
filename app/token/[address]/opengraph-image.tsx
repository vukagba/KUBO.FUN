import { ImageResponse } from "next/og";

export const alt = "Starknet token market on KuboFun";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

type RouteContext = { params: Promise<{ address: string }> };

export default async function TokenOpenGraphImage({ params }: RouteContext) {
  const { address } = await params;
  let name = "Starknet Token";
  let symbol = "TOKEN";
  try {
    const response = await fetch(new URL(`/api/tokens/${encodeURIComponent(address)}`, "https://kubofun.app"), {
      next: { revalidate: 300 },
    });
    if (response.ok) {
      const payload = await response.json();
      if (typeof payload?.token?.name === "string") name = payload.token.name;
      if (typeof payload?.token?.symbol === "string") symbol = payload.token.symbol;
    }
  } catch {
    // Use the fallback card if token metadata is temporarily unavailable.
  }
  const shortAddress = address.length > 22 ? address.slice(0, 10) + "…" + address.slice(-8) : address;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 76px", color: "#F4F0E6", background: "radial-gradient(circle at 86% 16%, rgba(214,182,108,0.22), transparent 34%), linear-gradient(135deg, #101A2A 0%, #142338 58%, #0B1421 100%)", fontFamily: "Arial, sans-serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div style={{ width: 48, height: 48, borderRadius: 14, border: "2px solid #D6B66C", display: "flex", alignItems: "center", justifyContent: "center", color: "#D6B66C", fontSize: 30, fontWeight: 800 }}>K</div>
            <div style={{ display: "flex", fontSize: 30, fontWeight: 800 }}>KuboFun</div>
          </div>
          <div style={{ display: "flex", color: "#D6B66C", fontSize: 17, fontWeight: 700, letterSpacing: 2 }}>STARKNET MAINNET</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 980 }}>
          <div style={{ display: "flex", color: "#D6B66C", fontSize: 18, fontWeight: 700, letterSpacing: 4 }}>TOKEN MARKET</div>
          <div style={{ display: "flex", fontSize: 70, lineHeight: 1.05, fontWeight: 800, letterSpacing: -2 }}>{name}</div>
          <div style={{ display: "flex", fontSize: 36, color: "#D6B66C", fontWeight: 700 }}>{symbol}</div>
          <div style={{ display: "flex", fontSize: 19, color: "#C7D0DA" }}>{shortAddress}</div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid rgba(255,255,255,0.16)", paddingTop: 22 }}>
          <div style={{ display: "flex", color: "#C7D0DA", fontSize: 20 }}>Discover · Analyse · Trade through Ekubo</div>
          <div style={{ display: "flex", color: "#D6B66C", fontSize: 20, fontWeight: 700 }}>kubofun.app</div>
        </div>
      </div>
    ),
    { ...size },
  );
}
