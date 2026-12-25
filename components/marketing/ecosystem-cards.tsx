import { BookOpen, Building2, ExternalLink, Sparkles } from "lucide-react";
import Link from "next/link";
import {
  ecosystemAccountLinks,
  ecosystemCopy,
  ecosystemDestinations,
  ecosystemDirection,
  type EcosystemId,
} from "@/lib/marketing/ecosystem";

const visuals = {
  zekr: {
    icon: BookOpen,
    art: "bg-gradient-to-br from-emerald-950 to-emerald-700 text-emerald-100",
  },
  abrar: {
    icon: Building2,
    art: "bg-gradient-to-br from-slate-900 to-blue-700 text-blue-100",
  },
  royal: {
    icon: Sparkles,
    art: "bg-gradient-to-br from-indigo-950 to-indigo-700 text-indigo-100",
  },
} satisfies Record<EcosystemId, { icon: typeof BookOpen; art: string }>;

const appearanceClasses = {
  light: {
    surface: "border-slate-200 bg-white text-slate-900",
    muted: "text-slate-600",
    secondary: "border-slate-300 hover:bg-slate-100",
    primary: "border-slate-500 bg-slate-100 hover:bg-slate-200",
  },
  dark: {
    surface: "border-slate-700 bg-slate-950 text-slate-100",
    muted: "text-slate-300",
    secondary: "border-slate-700 hover:bg-slate-800",
    primary: "border-cyan-600 bg-slate-800 hover:bg-slate-700",
  },
} as const;

const actionClass =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-center text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-4";

/** Public directory only. The icon artwork is not a screenshot or a connection status. */
export function EcosystemCards({
  lang,
  appearance = "light",
}: {
  lang: "ar" | "en";
  appearance?: keyof typeof appearanceClasses;
}) {
  const copy = ecosystemCopy[lang];
  const styles = appearanceClasses[appearance];

  return (
    <section
      aria-labelledby="zooka-ecosystem-heading"
      className="space-y-6"
      dir={ecosystemDirection(lang)}
      id="ecosystem"
      lang={lang}
    >
      <div className="space-y-2">
        <h2 className="text-3xl font-semibold" id="zooka-ecosystem-heading">
          {copy.title}
        </h2>
        <p className={styles.muted}>{copy.subtitle}</p>
      </div>

      <ul className="grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {ecosystemDestinations.map((app) => {
          const { icon: Icon, art } = visuals[app.id];
          return (
            <li
              className={`flex min-w-0 flex-col gap-4 rounded-2xl border p-4 ${styles.surface}`}
              key={app.id}
            >
              {/* Original decorative icon art; no external embeds or app screenshots. */}
              <div
                aria-hidden="true"
                className={`flex min-h-36 items-center justify-center rounded-xl ${art}`}
              >
                <div className="rounded-2xl border border-white/20 bg-white/10 p-5">
                  <Icon className="size-12" strokeWidth={1.5} />
                </div>
              </div>
              <div className="space-y-2">
                <p className={`text-xs font-medium ${styles.muted}`}>
                  {app.category[lang]}
                </p>
                <h3 className="text-xl font-semibold">{app.name[lang]}</h3>
                <p className={`text-sm leading-relaxed ${styles.muted}`}>
                  {app.description[lang]}
                </p>
              </div>
              <a
                className={`${actionClass} ${styles.secondary} mt-auto`}
                href={app.href}
                referrerPolicy="no-referrer"
                rel="noreferrer"
              >
                {app.action[lang]}
                <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
              </a>
              {"secondaryLink" in app && (
                <a
                  className={`${actionClass} ${styles.secondary}`}
                  href={app.secondaryLink.href}
                  referrerPolicy="no-referrer"
                  rel="noreferrer"
                >
                  {app.secondaryLink.action[lang]}
                  <ExternalLink
                    aria-hidden="true"
                    className="size-4 shrink-0"
                  />
                </a>
              )}
            </li>
          );
        })}
      </ul>

      <p className={`text-sm ${styles.muted}`}>{copy.freeNote}</p>
      <div className={`space-y-3 rounded-2xl border p-5 ${styles.surface}`}>
        <h3 className="font-semibold">{copy.accountTitle}</h3>
        <p className={`text-sm leading-relaxed ${styles.muted}`}>
          {copy.accountBody}
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            className={`${actionClass} ${styles.primary}`}
            href={ecosystemAccountLinks.login}
            prefetch={false}
          >
            {copy.login}
          </Link>
          <Link
            className={`${actionClass} ${styles.secondary}`}
            href={ecosystemAccountLinks.register}
            prefetch={false}
          >
            {copy.register}
          </Link>
        </div>
      </div>
    </section>
  );
}
