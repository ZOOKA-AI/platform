"use client";

import { useMemo, useState } from "react";
import {
  Blocks,
  Cable,
  ClipboardList,
  Code2,
  LayoutTemplate,
  Mic,
  Search,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import {
  INTEGRATION_PROVIDERS,
  PROVIDER_CATEGORIES,
} from "@/lib/integrations/providers";
import {
  additionalRequestedProviders,
  extraAutomationProviders,
  getStudioTemplateCards,
  implementedConnectionIds,
  type StudioSection,
} from "@/lib/studio";
import { ProviderIcon } from "./provider-icon";
import styles from "./studio.module.css";

type Tab = "templates" | "integrations" | "tools";

const TABS: readonly { id: Tab; label: string; labelEn: string; icon: typeof Blocks }[] = [
  { id: "templates", label: "قوالب", labelEn: "Templates", icon: LayoutTemplate },
  { id: "integrations", label: "تكاملات", labelEn: "Integrations", icon: Cable },
  { id: "tools", label: "أدوات", labelEn: "Tools", icon: Wrench },
] as const;

const TOOLS: readonly {
  section: StudioSection;
  title: string;
  titleEn: string;
  description: string;
  descriptionEn: string;
  icon: typeof Blocks;
}[] = [
  {
    section: "agent",
    title: "مخطط الوكيل",
    titleEn: "Agent planner",
    description: "حوّل الفكرة إلى طلب واضح بهدف وسياق ومخرج قابل للمراجعة.",
    descriptionEn: "Turn an idea into a brief with a goal, context and an output to review.",
    icon: Blocks,
  },
  {
    section: "tasks",
    title: "لوحة المهام",
    titleEn: "Task board",
    description: "رتّب الخطوات اليدوية وتابع ما اكتمل وما لم يبدأ.",
    descriptionEn: "Organize manual steps and track what’s done and what’s next.",
    icon: ClipboardList,
  },
  {
    section: "code",
    title: "الكود والمعاينة",
    titleEn: "Code and preview",
    description: "حرّر HTML داخل المتصفح وشاهد النتيجة في معاينة معزولة.",
    descriptionEn: "Edit HTML in the browser and see the result in an isolated preview.",
    icon: Code2,
  },
  {
    section: "media",
    title: "الصوت وتسجيل الشاشة",
    titleEn: "Voice and screen recording",
    description: "سجّل ملاحظة صوتية أو الشاشة وحوّل الفكرة إلى نص.",
    descriptionEn: "Record a voice note or your screen, or dictate an idea as text.",
    icon: Mic,
  },
] as const;

/**
 * One searchable catalog for every starting point: templates, integrations and
 * the built-in tools. It replaces hunting through the sidebar for each list.
 */
export function CatalogHub({
  lang,
  onNavigate,
  onUseTemplate,
}: {
  lang: "ar" | "en";
  onNavigate: (section: StudioSection) => void;
  onUseTemplate: (id: string) => void;
}) {
  const t = (ar: string, en: string) => (lang === "en" ? en : ar);
  const [tab, setTab] = useState<Tab>("templates");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");

  const providers = useMemo(
    () => [
      ...INTEGRATION_PROVIDERS,
      ...extraAutomationProviders,
      ...additionalRequestedProviders,
    ],
    [],
  );

  const q = query.trim().toLocaleLowerCase();

  const cards = getStudioTemplateCards(lang);
  const templates = cards.filter((card) =>
    `${card.title} ${card.category} ${card.description}`
      .toLocaleLowerCase()
      .includes(q),
  );

  const filteredProviders = providers.filter(
    (p) =>
      (category === "all" || category === p.category) &&
      `${p.name} ${p.nameAr}`.toLocaleLowerCase().includes(q),
  );

  const tools = TOOLS.map((tool) => ({
    ...tool,
    title: t(tool.title, tool.titleEn),
    description: t(tool.description, tool.descriptionEn),
  })).filter((tool) =>
    `${tool.title} ${tool.description}`.toLocaleLowerCase().includes(q)
  );

  return (
    <>
      <div className={styles.toolbar}>
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={t("ابحث في الكتالوج…", "Search the catalog…")}
        />
        {tab === "integrations" ? (
          <label className={styles.selectLabel}>
            {t("التصنيف", "Category")}
            <select
              onChange={(e) => setCategory(e.target.value)}
              value={category}
            >
              <option value="all">{t("كل التصنيفات", "All categories")}</option>
              {Object.entries(PROVIDER_CATEGORIES).map(([id, c]) => (
                <option key={id} value={id}>
                  {c[lang]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <div
        aria-label={t("أقسام الكتالوج", "Catalog sections")}
        className={styles.catalogTabs}
        role="tablist"
      >
        {TABS.map(({ id, label, labelEn, icon: Icon }) => {
          const count =
            id === "templates"
              ? cards.length
              : id === "integrations"
                ? providers.length
                : TOOLS.length;
          return (
            <button
              aria-selected={tab === id}
              className={`${styles.catalogTab} ${tab === id ? styles.catalogTabActive : ""}`}
              key={id}
              onClick={() => setTab(id)}
              role="tab"
              type="button"
            >
              <Icon size={16} /> {t(label, labelEn)}
              <small>{count}</small>
            </button>
          );
        })}
      </div>

      {tab === "templates" ? (
        <div className={styles.catalogGrid}>
          {templates.map((card) => (
            <article className={styles.catalogCard} key={card.id}>
              <span
                className={styles.catalogBadge}
                style={{ background: card.color }}
              >
                <LayoutTemplate size={14} />
              </span>
              <h3>{card.title}</h3>
              <p className={styles.catalogMeta}>{card.category} · HTML + CSS</p>
              <p>{card.description}</p>
              <button
                className={styles.secondary}
                onClick={() => onUseTemplate(card.id)}
                type="button"
              >
                {t("استخدم القالب", "Use template")}
              </button>
            </article>
          ))}
          {templates.length === 0 ? (
            <p className={styles.catalogEmpty}>
              {t("لا يوجد قالب مطابق للبحث.", "No templates match your search.")}
            </p>
          ) : null}
        </div>
      ) : null}

      {tab === "integrations" ? (
        <div className={styles.catalogGrid}>
          {filteredProviders.map((p) => {
            const implemented = implementedConnectionIds.has(p.id);
            return (
              <article className={styles.catalogCard} key={p.id}>
                <span className={styles.catalogBadge}>
                  <ProviderIcon id={p.id} />
                </span>
                <h3>{t(p.nameAr, p.name)}</h3>
                <p className={styles.catalogMeta}>
                  {PROVIDER_CATEGORIES[p.category]?.[lang] ?? p.category}
                </p>
                <p className={styles.catalogStatus}>
                  {implemented ? (
                    <>
                      <ShieldCheck size={14} />{" "}
                      {t("إعداد ربط منفّذ", "Connection setup available")}
                    </>
                  ) : (
                    t("قيد التجهيز", "Not enabled")
                  )}
                </p>
                <button
                  className={styles.secondary}
                  onClick={() => onNavigate("integrations")}
                  type="button"
                >
                  {t("التفاصيل", "Details")}
                </button>
              </article>
            );
          })}
          {filteredProviders.length === 0 ? (
            <p className={styles.catalogEmpty}>
              {t("لا يوجد تكامل مطابق للبحث.", "No integrations match your search.")}
            </p>
          ) : null}
        </div>
      ) : null}

      {tab === "tools" ? (
        <div className={styles.catalogGrid}>
          {tools.map((tool) => {
            const Icon = tool.icon;
            return (
              <article className={styles.catalogCard} key={tool.section}>
                <span className={styles.catalogBadge}>
                  <Icon size={16} />
                </span>
                <h3>{tool.title}</h3>
                <p>{tool.description}</p>
                <button
                  className={styles.secondary}
                  onClick={() => onNavigate(tool.section)}
                  type="button"
                >
                  {t("افتح", "Open")}
                </button>
              </article>
            );
          })}
          {tools.length === 0 ? (
            <p className={styles.catalogEmpty}>
              {t("لا توجد أداة مطابقة للبحث.", "No tools match your search.")}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className={styles.search}>
      <Search size={16} />
      <input
        aria-label={placeholder}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        type="search"
        value={value}
      />
    </label>
  );
}
