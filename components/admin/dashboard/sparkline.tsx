import type { Trend } from "@/lib/admin/command-center";

/**
 * A tiny SVG trend line. No chart dependency, so the dashboard ships no new
 * bundle weight and cannot break a build for a library upgrade.
 */
export function Sparkline({
  series,
  tone = "violet",
}: {
  series: Trend[];
  tone?: "violet" | "rose";
}) {
  if (series.length < 2) {
    return null;
  }

  const values = series.map((point) => point.value);
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const width = 120;
  const height = 32;
  const step = width / (series.length - 1);

  const points = series.map((point, index) => {
    const x = index * step;
    const y = height - ((point.value - min) / span) * (height - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const stroke = tone === "rose" ? "#FB7185" : "#A78BFA";
  const fill =
    tone === "rose" ? "rgba(251,113,133,0.18)" : "rgba(167,139,250,0.18)";

  return (
    <svg
      aria-label="trend"
      className="h-8 w-full"
      role="img"
      viewBox={`0 0 ${width} ${height}`}
    >
      <polygon
        fill={fill}
        points={`0,${height} ${points.join(" ")} ${width},${height}`}
      />
      <polyline
        fill="none"
        points={points.join(" ")}
        stroke={stroke}
        strokeLinejoin="round"
        strokeWidth="1.6"
      />
    </svg>
  );
}
