"use client";
import Image from "next/image";

export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <Image unoptimized
      className="brand-mark"
      src="/mark-metallic.svg"
      alt=""
      width={size}
      height={Math.round(size * 1.32)}
    />
  );
}

export function BrandLockup({ product, desk }: { product: string; desk?: string }) {
  return (
    <div className="brand-lockup">
      <BrandMark />
      <div>
        {desk ? <p className="eyebrow">{desk}</p> : null}
        <strong>{product}</strong>
      </div>
    </div>
  );
}
