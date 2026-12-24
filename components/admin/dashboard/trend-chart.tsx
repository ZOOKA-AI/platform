"use client";

import { useMemo, useState } from "react";
import type { Trend } from "@/lib/admin/command-center";
import { formatCount } from "@/lib/admin/format";
import type { Lang } from "@/lib/i18n";

type Range = 7 | 14 | 30;

const RANGES: Range[] = [7, 14, 30];

function sum(series: Trend[]): number {
  return series.reduce((total, point) => total + point.value, 0);
}

/**
 * Stock-style area chart over real daily counts. The range switch compares the
 * selected window against the window before it, so every arrow is a measured
 * change, not a decoration.
 */
export function TrendChart({
  series,
  title,
  tone = "violet",
  lang,
}: {
  series: Trend[];
  title: string;
  tone?: "violet" | "rose";
  lang: Lang;
}) {
  const [range, setRange] = useState<Range>(7);

  const view = useMemo(() => {
    const current = series.slice(-range);
    const previous = series.slice(
      Math.max(0, series.length - range * 2),
      series.length - range
    );
    const currentTotal = sum(current);
    const previousTotal = sum(previous);
    const change =
      previousTotal === 0
        ? currentTotal === 0
          ? 0
          : null
        : Math.round(((currentTotal - previousTotal) / previousTotal) * 1000) /
          10;
    return { current, currentTotal, previousTotal, change };
  }, [series, range]);

  const width = 640;
  const height = 180;
  const values = view.current.map((point) => point.value);
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const step =
    view.current.length > 1 ? width / (view.current.length - 1) : width;

  const coords = view.current.map((point, index) => {
    const x = index * step;
    const y = height - ((point.value - min) / span) * (height - 16) - 8;
    return { x, y, value: point.value, day: point.day };
  });

  const lastCoord = coords.at(-1);
  const line = coords
    .map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(" ");
  const stroke = tone === "rose" ? "#FB7185" : "#A78BFA";
  const areaId = `area-${tone}-${range}`;
  const up = (view.change ?? 0) > 0;

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-white/60">{title}</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-semibold text-white tabular-nums">
              {formatCount(view.currentTotal)}
            </span>
            {view.change === null ? null : (
              <span
                className={`text-[11px] font-semibold ${tone === "rose" ? (up ? "text-rose-300" : "text-emerald-300") : up ? "text-emerald-300" : "text-rose-300"}`}
              >
                {up ? "▲" : view.change === 0 ? "→" : "▼"}{" "}
                {Math.abs(view.change)}%
              </span>
            )}
          </div>
        </div>
        <div className="flex gap-1 rounded-full border border-white/10 p-0.5">
          {RANGES.map((option) => (
            <button
              className={`rounded-full px-2.5 py-1 text-[10px] font-medium transition ${
                range === option
                  ? "bg-violet-500/25 text-white"
                  : "text-white/50 hover:text-white/80"
              }`}
              key={option}
              onClick={() => setRange(option)}
              type="button"
            >
              {option} {lang === "ar" ? "يوم" : "d"}
            </button>
          ))}
        </div>
      </div>

      <svg
        aria-label={title}
        className="mt-3 h-40 w-full"
        role="img"
        viewBox={`0 0 ${width} ${height}`}
      >
        <defs>
          <linearGradient id={areaId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.35" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <polygon
          fill={`url(#${areaId})`}
          points={`0,${height} ${line} ${width},${height}`}
        />
        <polyline
          fill="none"
          points={line}
          stroke={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
        />
        {lastCoord ? (
          <circle cx={lastCoord.x} cy={lastCoord.y} fill={stroke} r="3.5" />
        ) : null}
      </svg>

      <div className="mt-1 flex justify-between text-[10px] text-white/35">
        <span>{view.current[0]?.day ?? "—"}</span>
        <span>{view.current.at(-1)?.day ?? "—"}</span>
      </div>
    </div>
  );
}
