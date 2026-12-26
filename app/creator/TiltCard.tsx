"use client";

import type { PointerEvent, ReactNode } from "react";

// A card that leans gently towards the mouse. It stays flat when animations are off.
export default function TiltCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  function move(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    event.currentTarget.style.transform = `perspective(900px) rotateX(${-y * 4}deg) rotateY(${x * 4}deg) translateY(-3px)`;
  }
  return (
    <div onPointerMove={move} onPointerLeave={(e) => { e.currentTarget.style.transform = ""; }}
      className={`rounded-2xl border border-[#D6B66C]/25 bg-[#17263A] shadow-[0_18px_40px_-20px_rgba(0,0,0,0.45),0_4px_12px_-6px_rgba(214,182,108,0.35)] transition-transform duration-150 will-change-transform ${className}`}>
      {children}
    </div>
  );
}
