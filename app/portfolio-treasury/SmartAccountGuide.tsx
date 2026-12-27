"use client";

const steps = [
  { title: "Create", detail: "Create a child wallet." },
  { title: "Fund", detail: "Add KUBO and STRK for fees." },
  { title: "Trade", detail: "Approve tokens and Ekubo pools." },
  { title: "Sell", detail: "Set an automatic sell amount and total limit." },
  { title: "Withdraw", detail: "Move remaining tokens to your owner wallet." },
];

export default function SmartAccountGuide() {
  return (
    <div className="mt-5 rounded-xl border p-4" style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--foreground)" }}>
      <h4 className="text-sm font-bold">Your wallet journey</h4>
      <div className="mt-3 grid gap-2 sm:grid-cols-5">
        {steps.map((step, index) => (
          <div key={step.title} className="rounded-lg border p-3" style={{ borderColor: "var(--border)" }}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold" style={{ background: "var(--accent)", color: "#101A2A" }}>{index + 1}</span>
                <span className="text-sm font-bold">{step.title}</span>
              </div>
              {index < steps.length - 1 ? <span className="text-lg font-bold" style={{ color: "var(--accent)" }} aria-hidden="true">→</span> : null}
            </div>
            <p className="mt-2 text-xs leading-5" style={{ color: "var(--muted)" }}>{step.detail}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
