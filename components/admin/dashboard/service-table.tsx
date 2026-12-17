import type { ServiceStatus } from "@/lib/admin/command-center";
import type { Lang } from "@/lib/i18n";

const LABELS: Record<
  ServiceStatus["state"],
  { ar: string; en: string; className: string }
> = {
  up: {
    ar: "يعمل",
    en: "Operational",
    className: "bg-emerald-500/15 text-emerald-300",
  },
  down: { ar: "متوقف", en: "Down", className: "bg-rose-500/15 text-rose-300" },
  not_connected: {
    ar: "غير متصلة",
    en: "Not connected",
    className: "bg-white/10 text-white/55",
  },
  unverified: {
    ar: "غير مُتحقَّق",
    en: "Unverified",
    className: "bg-amber-500/15 text-amber-300",
  },
};

export function ServiceTable({
  services,
  lang,
}: {
  services: ServiceStatus[];
  lang: Lang;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04]">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <p className="text-xs font-medium text-white/60">
          {lang === "ar" ? "حالة البنية التحتية" : "Infrastructure status"}
        </p>
        <span className="text-[10px] text-white/35">
          {lang === "ar"
            ? "فحص حقيقي عند كل تحميل"
            : "live probe on every load"}
        </span>
      </div>
      <ul className="divide-y divide-white/5">
        {services.map((service) => {
          const label = LABELS[service.state];
          return (
            <li
              className="flex items-center justify-between gap-3 px-4 py-2.5"
              key={service.key}
            >
              <div className="min-w-0">
                <p className="truncate text-[13px] text-white/85">
                  {service.name}
                </p>
                <p className="truncate text-[10px] text-white/35">
                  {service.detail}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {service.latencyMs === null ? null : (
                  <span className="text-[10px] text-white/30 tabular-nums">
                    {service.latencyMs}ms
                  </span>
                )}
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${label.className}`}
                >
                  {lang === "ar" ? label.ar : label.en}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
