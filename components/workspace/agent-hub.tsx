"use client";

import {
  ArrowUpRight,
  AudioLines,
  Blocks,
  Bot,
  Braces,
  CalendarClock,
  ChartNoAxesCombined,
  CheckCheck,
  Clapperboard,
  FileText,
  FolderKanban,
  Globe,
  LayoutGrid,
  type LucideIcon,
  Mail,
  MessageSquareText,
  MonitorSmartphone,
  Network,
  Orbit,
  Palette,
  Plug,
  Rocket,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Users,
  Workflow,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { NotificationCenter } from "@/components/workspace/notification-center";
import styles from "./agent-hub.module.css";

type Destination = [string, string, string, LucideIcon, "manage"?];
const destinations: Destination[] = [
  ["/?panel=models", "مبدّل النماذج", "Models", SlidersHorizontal],
  ["/workspace/agents", "الوكلاء", "Agents", Bot],
  ["/workspace/agent-browser-planner", "متصفح الوكيل", "Agent browser", Globe],
  [
    "/workspace/commander",
    "المهام والموافقات",
    "Tasks & approvals",
    CheckCheck,
  ],
  ["/workspace/live", "الصوت والجلسات", "Voice & screen", AudioLines],
  ["/settings/integrations", "التكاملات", "Integrations", Plug],
  ["/workspace/app-builder", "منشئ المواقع", "Web builder", Braces],
  ["/workspace/video", "صناعة الفيديو", "Video", Clapperboard],
  ["/workspace/skills", "المهارات", "Skills", Sparkles],
  ["/studio", "الاستوديو الإبداعي", "Creative studio", Palette],
  ["/workspace/n8n-automation", "أتمتة n8n", "Workflows", Workflow, "manage"],
  ["/workspace/schedules", "المهام المجدولة", "Schedules", CalendarClock],
  ["/workspace/projects", "المشاريع", "Projects", FolderKanban],
  ["/workspace/documents", "المستندات", "Documents", FileText],
  ["/workspace/launch", "خطة العمل", "Business plan", Rocket],
  [
    "/workspace/usage",
    "الاستهلاك والرصيد",
    "Usage & balance",
    ChartNoAxesCombined,
  ],
  ["/settings/channels", "قنوات التواصل", "Channels", Mail],
  ["/workspace", "الفريق والدعوات", "Team", Users],
  ["/settings", "الإعدادات", "Settings", Settings2],
  ["/workspace/studio", "لوحة الاستوديو", "Studio console", Blocks],
  [
    "/workspace/live-browser",
    "التصفح المباشر",
    "Live browser",
    MonitorSmartphone,
  ],
  ["/changelog", "ما الجديد", "Releases", Orbit],
];

export function AgentHub({
  lang,
  canManage,
}: {
  lang: "ar" | "en";
  canManage: boolean;
}) {
  const ar = lang === "ar";
  const [grid, setGrid] = useState(false);
  const [query, setQuery] = useState("");
  const items = destinations.filter(
    ([, arabic, english, , role]) =>
      (!role || canManage) &&
      `${arabic} ${english}`.toLowerCase().includes(query.trim().toLowerCase())
  );
  const expanded = grid || Boolean(query.trim());
  const card = ([href, arabic, english, Icon]: Destination) => (
    <Link className={styles.card} href={href} key={href} prefetch={false}>
      <Icon aria-hidden="true" size={21} />
      <span>
        {ar ? arabic : english}
        {ar && <small dir="ltr">{english}</small>}
      </span>
    </Link>
  );
  return (
    <section
      aria-labelledby="agent-heading"
      className={styles.hub}
      id="super-agent"
    >
      <div className={styles.bar}>
        <div>
          <span className={styles.brand} dir="ltr">
            ZOOKA / SUPER AGENT
          </span>
          <h2 id="agent-heading">{ar ? "مساحة الوكيل" : "Agent workspace"}</h2>
        </div>
        <div className={styles.switcher}>
          <NotificationCenter />
          <button
            aria-label={ar ? "خريطة المساحة" : "Workspace map"}
            aria-pressed={!expanded}
            onClick={() => {
              setGrid(false);
              setQuery("");
            }}
            type="button"
          >
            <Network size={19} />
          </button>
          <button
            aria-label={ar ? "كل الأدوات" : "All tools"}
            aria-pressed={expanded}
            onClick={() => setGrid(true)}
            type="button"
          >
            <LayoutGrid size={19} />
          </button>
        </div>
      </div>
      {expanded ? (
        <div>
          <label className={styles.search}>
            <Search size={18} />
            <input
              aria-label={ar ? "البحث في الأدوات" : "Search tools"}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                ar ? "ابحث عن أداة أو صفحة…" : "Find a tool or page…"
              }
              type="search"
              value={query}
            />
          </label>
          <div className={styles.grid}>{items.map(card)}</div>
          {!items.length && (
            <p role="status">
              {ar ? "لم نجد أداة بهذا الاسم" : "No matching tools"}
            </p>
          )}
        </div>
      ) : (
        <div className={styles.orbit}>
          <div className={styles.rail}>{items.slice(0, 4).map(card)}</div>
          <div className={styles.core}>
            <Image
              alt=""
              height={405}
              priority
              sizes="(max-width: 680px) 94vw, 450px"
              src="/images/zooka-mascot.webp"
              width={720}
            />
            <div className={styles.actions}>
              <Link href="/?mode=work" prefetch={false}>
                <Rocket size={18} />
                {ar ? "ابدأ مهمة" : "Start task"}
              </Link>
              <Link href="/" prefetch={false}>
                <MessageSquareText size={18} />
                {ar ? "محادثة" : "Chat"}
              </Link>
            </div>
          </div>
          <div className={styles.rail}>{items.slice(4, 8).map(card)}</div>
        </div>
      )}
      <div className={styles.footer}>
        <button
          onClick={() => {
            setGrid(!expanded);
            setQuery("");
          }}
          type="button"
        >
          {expanded ? <Network size={17} /> : <LayoutGrid size={17} />}
          {expanded
            ? ar
              ? "خريطة المساحة"
              : "Workspace map"
            : ar
              ? "كل أدوات المساحة"
              : "All workspace tools"}
        </button>
        <Link href="/workspace/usage" prefetch={false}>
          {ar ? "الاستهلاك والرصيد" : "Usage & balance"}
          <ArrowUpRight size={16} />
        </Link>
      </div>
    </section>
  );
}
