import { ImageResponse } from "next/og";

export const alt = "KuboFun — Starknet token launchpad, markets and Ekubo-powered trading";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 76px",
          color: "#F4F0E6",
          background: "radial-gradient(circle at 85% 18%, rgba(214,182,108,0.22), transparent 34%), linear-gradient(135deg, #101A2A 0%, #142338 58%, #0B1421 100%)",
          fontFamily: "Arial, sans-serif",
          position: "relative",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div style={{ width: 48, height: 48, borderRadius: 14, border: "2px solid #D6B66C", display: "flex", alignItems: "center", justifyContent: "center", color: "#D6B66C", fontSize: 30, fontWeight: 800 }}>K</div>
            <div style={{ display: "flex", fontSize: 30, fontWeight: 800, letterSpacing: 1 }}>KuboFun</div>
          </div>
          <div style={{ display: "flex", border: "1px solid rgba(214,182,108,0.55)", borderRadius: 999, padding: "12px 22px", color: "#D6B66C", fontSize: 16, letterSpacing: 2, fontWeight: 700 }}>STARKNET MAINNET</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 930 }}>
          <div style={{ display: "flex", color: "#D6B66C", fontSize: 18, fontWeight: 700, letterSpacing: 5 }}>LAUNCH · DISCOVER · TRADE</div>
          <div style={{ display: "flex", flexDirection: "column", fontSize: 76, lineHeight: 1.08, fontWeight: 800, letterSpacing: -3 }}>
            <span>Launch your token.</span>
            <span style={{ color: "#D6B66C" }}>Build your market.</span>
          </div>
          <div style={{ display: "flex", color: "#C7D0DA", fontSize: 27, lineHeight: 1.4 }}>Create tokens, explore Starknet markets and trade through Ekubo liquidity.</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          {["DIRECT EKUBO MARKETS", "FIXED-SUPPLY LAUNCHES", "CREATOR ECONOMICS"].map((label) => (
            <div key={label} style={{ display: "flex", border: "1px solid rgba(255,255,255,0.16)", borderRadius: 12, padding: "14px 18px", color: "#E8D7AF", fontSize: 14, fontWeight: 700, letterSpacing: 1 }}>{label}</div>
          ))}
          <div style={{ marginLeft: "auto", display: "flex", color: "#A7B2C0", fontSize: 18 }}>kubofun.app</div>
        </div>
      </div>
    ),
    { ...size },
  );
}
