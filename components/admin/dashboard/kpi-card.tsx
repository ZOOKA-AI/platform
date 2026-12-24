import type { Kpi } from "@/lib/admin/command-center";
import { formatCount } from "@/lib/admin/format";
import type { Lang } from "@/lib/i18n";

import { Sparkline } from "./sparkline";

export function KpiCard({ kpi, lang }: { kpi: Kpi; lang: Lang }) {
  const label = lang === "ar" ? kpi.labelAr : kpi.labelEn;
  const up = kpi.deltaPct !== null && kpi.deltaPct > 0;
  const flat = kpi.deltaPct === 0;
  const tone = kpi.key === "failures" ? "rose" : "violet";

  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-medium tracking-wide text-white/55">
          {label}
        </p>
        {kpi.deltaPct === null ? null : (
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              flat
                ? "bg-white/10 text-white/70"
                : up
                  ? tone === "rose"
                    ? "bg-rose-500/15 text-rose-300"
                    : "bg-emerald-500/15 text-emerald-300"
                  : tone === "rose"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-rose-500/15 text-rose-300"
            }`}
            title={
              lang === "ar"
                ? "مقارنة بسبعة أيام سابقة"
                : "versus the previous 7 days"
            }
          >
            <span aria-hidden>{flat ? "→" : up ? "▲" : "▼"}</span>
            {Math.abs(kpi.deltaPct)}%
          </span>
        )}
      </div>

      <p className="mt-2 text-2xl font-semibold text-white tabular-nums">
        {kpi.state === "unavailable" ? (
          <span className="text-base text-amber-300">
            {lang === "ar" ? "غير متاحة" : "Unavailable"}
          </span>
        ) : (
          formatCount(kpi.value)
        )}
      </p>

      {kpi.series.length > 1 ? (
        <div className="mt-2">
          <Sparkline series={kpi.series} tone={tone} />
        </div>
      ) : null}

      <p
        className="mt-2 truncate text-[10px] text-white/35"
        title={kpi.reason ?? kpi.source}
      >
        {kpi.state === "unavailable" ? (kpi.reason ?? "—") : kpi.source}
      </p>
    </div>
  );
}
