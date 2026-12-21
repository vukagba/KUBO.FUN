"use client";

import { useEffect, useState } from "react";

type TokenLogoProps = {
  src?: string | null;
  symbol?: string | null;
  alt?: string;
  className?: string;
  imageClassName?: string;
};

export default function TokenLogo({
  src,
  symbol,
  alt = "",
  className = "h-10 w-10",
  imageClassName = "h-full w-full object-cover",
}: TokenLogoProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const initial = (symbol || "?").trim().slice(0, 1).toUpperCase() || "?";

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full ${className}`}
      aria-label={alt || `${symbol || "Token"} logo`}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={alt}
          className={imageClassName}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center rounded-full bg-[#26364B] text-sm font-bold text-[#D6B66C]">
          {initial}
        </span>
      )}
    </span>
  );
}
