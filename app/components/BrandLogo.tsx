"use client";

import Image from "next/image";

type BrandLogoProps = {
  width?: number;
  height?: number;
  className?: string;
};

/** The single canonical KuboFun brand mark. Keep the 3D transparent artwork inside the SVG wrapper. */
export default function BrandLogo({ width = 96, height = 96, className = "" }: BrandLogoProps) {
  return (
    <Image
      src="/kubofun-logo-transparent.svg"
      alt="KuboFun logo"
      width={width}
      height={height}
      unoptimized
      className={className}
    />
  );
}
