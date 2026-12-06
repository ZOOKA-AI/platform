"use client";

import {
  ArrowUpLeft,
  ArrowUpRight,
  Blocks,
  Bot,
  Cable,
  Check,
  CheckCheck,
  ChevronLeft,
  ClipboardList,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Gamepad2,
  Globe2,
  LayoutDashboard,
  LayoutTemplate,
  Menu,
  Mic,
  Monitor,
  PanelLeftClose,
  Plus,
  Puzzle,
  Search,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  UserRound,
  Workflow,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CONNECTABLE_INTEGRATION_COUNT } from "@/lib/brand";
import {
  INTEGRATION_PROVIDERS,
  PROVIDER_CATEGORIES,
} from "@/lib/integrations/providers";
import {
  additionalRequestedProviders,
  extraAutomationProviders,
  getStudioTemplateCards,
  implementedConnectionIds,
  type LocalProject,
  PROJECT_STORAGE_KEY,
  parseLocalProjects,
  type StudioSection,
  starterTemplates,
  studioNavGroups,
  studioSections,
} from "@/lib/studio";
import { studioExtensionSlots } from "@/lib/studio-extensions";
import { AgentBrief } from "./agent-brief";
import { CatalogHub } from "./catalog";
import { CommandMenu } from "./command-menu";
import { Playground } from "./playground";
import { ProjectTransfer } from "./project-transfer";
import { ProviderGuide } from "./provider-guide";
import { ProviderIcon } from "./provider-icon";
import { ScreenRecorder } from "./screen-recorder";
import styles from "./studio.module.css";
import { TaskBoard } from "./task-board";
import { VoiceNotebook } from "./voice-notebook";

const sectionIconById: Record<StudioSection, typeof LayoutDashboard> = {
  home: LayoutDashboard,
  catalog: Blocks,
  projects: FolderOpen,
  tasks: ClipboardList,
  agent: Bot,
  code: Code2,
  templates: LayoutTemplate,
  play: Gamepad2,
  media: Mic,
  integrations: Cable,
  browser: Globe2,
  profile: UserRound,
  extensions: Puzzle,
};
const sectionHref = (id: StudioSection) =>
  id === "home" ? "/studio" : `/studio/${id}`;
const templateIds = new Set<string>(starterTemplates.map((t) => t.id));

export function Studio({
  section,
  lang = "ar",
}: {
  section: StudioSection;
  lang?: "ar" | "en";
}) {
  const t = (ar: string, en: string) => (lang === "en" ? en : ar);
  const router = useRouter();
  const createDialog = useRef<HTMLDialogElement>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  useEffect(() => {
    if (actionsOpen) createDialog.current?.showModal();
  }, [actionsOpen]);
  const [projects, setProjects] = useState<LocalProject[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [heroPrompt, setHeroPrompt] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [notice, setNotice] = useState("");
  const [connectedIds, setConnectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    fetch("/api/integrations/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (alive && Array.isArray(data?.connected)) {
          setConnectedIds(new Set<string>(data.connected));
        }
      })
      .catch(() => {
        // Guests and offline visitors keep the neutral badge.
      });
    return () => {
      alive = false;
    };
  }, []);
  const [guideProvider, setGuideProvider] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [code, setCode] = useState<string>(starterTemplates[0].html);
  const [previewCode, setPreviewCode] = useState<string>(
    starterTemplates[0].html
  );
  const [projectName, setProjectName] = useState<string>(
    starterTemplates[0].title
  );
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [editorTab, setEditorTab] = useState<"preview" | "code">("preview");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const load = async () => {
      let local: LocalProject[] = [];
      try {
        local = parseLocalProjects(localStorage.getItem(PROJECT_STORAGE_KEY));
      } catch {
        setNotice(
          t("التخزين المحلي غير متاح.", "Local storage is unavailable.")
        );
      }
      try {
        const res = await fetch("/api/studio/projects");
        if (res.ok) {
          const data = await res.json();
          const cloud = (data.projects || []).map((p: any) => ({
            id: p.id,
            name: p.name,
            html: p.html,
            updatedAt: p.updatedAt,
          }));
          // Merge: cloud first, then local not in cloud
          const cloudIds = new Set(cloud.map((c: any) => c.id));
          setProjects([...cloud, ...local.filter((l) => !cloudIds.has(l.id))]);
        } else {
          setProjects(local);
        }
      } catch {
        setProjects(local);
      }
      setLoaded(true);
    };
    load();
    const params = new URLSearchParams(window.location.search);
    const templateId = params.get("template");
    const projectId = params.get("project");
    const template = starterTemplates.find((t) => t.id === templateId);
    if (template) {
      setCode(template.html);
      setPreviewCode(template.html);
      setProjectName(template.title);
    }
    if (projectId) {
      try {
        const saved = parseLocalProjects(
          localStorage.getItem(PROJECT_STORAGE_KEY)
        ).find((p) => p.id === projectId);
        if (saved) {
          setCode(saved.html);
          setPreviewCode(saved.html);
          setProjectName(saved.name);
          setActiveProjectId(saved.id);
        } else
          setNotice(
            t(
              "لم يُعثر على هذا المشروع في هذا المتصفح.",
              "This project was not found in this browser."
            )
          );
      } catch {
        setNotice(
          t("تعذّر فتح المشروع المحلي.", "Could not open the local project.")
        );
      }
    }
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!actionsOpen && !menuOpen && !inspectorOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActionsOpen(false);
        setMenuOpen(false);
        setInspectorOpen(false);
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [actionsOpen, menuOpen, inspectorOpen]);

  const navigate = (id: StudioSection) => {
    if (
      dirty &&
      !window.confirm(
        t(
          "لديك تعديلات غير محفوظة. هل تريد مغادرة المحرر؟",
          "You have unsaved changes. Leave the editor?"
        )
      )
    )
      return;
    setMenuOpen(false);
    router.push(sectionHref(id));
  };
  const persist = (next: LocalProject[]) => {
    try {
      localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify(next));
      setProjects(next);
      return true;
    } catch {
      setNotice(
        t(
          "تعذّر الحفظ: قد تكون مساحة المتصفح ممتلئة. نزّل HTML لحماية عملك.",
          "Could not save: browser storage may be full. Download the HTML to keep your work."
        )
      );
      return false;
    }
  };

  const saveToCloud = async () => {
    if (!projectName.trim() || !code) return;
    try {
      const res = await fetch("/api/studio/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: projectName, html: code }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.project) {
        setActiveProjectId(data.project.id);
        setDirty(false);
        setNotice(
          t("تم حفظ المشروع في السحابة.", "Project saved to the cloud.")
        );
        return;
      }
      if (res.status === 401) {
        setNotice(
          t(
            "سجّل الدخول أولاً لحفظ المشروع في السحابة. الحفظ المحلي يعمل بدون حساب.",
            "Sign in to save the project to the cloud. Local saving works without an account."
          )
        );
      } else {
        setNotice(
          `${t("تعذّر الحفظ في السحابة", "Could not save to the cloud")}${data?.error ? `: ${data.error}` : ""}.`
        );
      }
    } catch {
      setNotice(t("خطأ في الاتصال بالسحابة.", "Could not reach the cloud."));
    }
  };

  const saveProject = () => {
    const trimmedName = projectName.trim();
    if (!trimmedName) {
      setNotice(t("أدخل اسم المشروع أولاً.", "Enter a project name first."));
      return;
    }
    const project = {
      id: activeProjectId ?? crypto.randomUUID(),
      name: trimmedName,
      html: code,
      updatedAt: new Date().toISOString(),
    };
    if (persist([project, ...projects.filter((p) => p.id !== project.id)])) {
      setActiveProjectId(project.id);
      setDirty(false);
      setNotice(
        t(
          "حُفظ محليًا. اضغط «حفظ في السحابة» للمزامنة.",
          "Saved locally. Press “Save to cloud” to sync."
        )
      );
    }
  };
  const download = () => {
    const url = URL.createObjectURL(
      new Blob([code], { type: "text/html;charset=utf-8" })
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "zooka-site.html";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(t("تم طلب تنزيل ملف HTML.", "HTML download requested."));
  };
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setNotice(t("نُسخ الكود.", "Code copied."));
    } catch {
      setNotice(
        t(
          "تعذّر النسخ. حدّد النص من تبويب الكود أو نزّل الملف.",
          "Could not copy. Select the text in the Code tab or download the file."
        )
      );
    }
  };
  const startFromPrompt = () => {
    const text = heroPrompt.trim();
    if (!text) return;
    try {
      sessionStorage.setItem("zooka-studio-prompt", text);
    } catch {
      // storage unavailable: the brief page still opens with an empty goal
    }
    setHeroPrompt("");
    navigate("agent");
  };
  const openTemplate = (id: string) => {
    if (!templateIds.has(id)) return;
    if (
      dirty &&
      !window.confirm(
        t(
          "فتح القالب سيستبدل تعديلاتك غير المحفوظة. متابعة؟",
          "Opening the template replaces your unsaved changes. Continue?"
        )
      )
    )
      return;
    window.location.assign(`/studio/code?template=${encodeURIComponent(id)}`);
  };
  const currentSection = studioSections.find((s) => s.id === section);
  const title = lang === "en" ? currentSection?.labelEn : currentSection?.label;
  const filteredProjects = projects.filter((p) =>
    p.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())
  );

  return (
    <div
      className={styles.studio}
      dir={lang === "en" ? "ltr" : "rtl"}
      lang={lang}
    >
      <a className={styles.skip} href="#studio-main">
        {t("تخطَّ إلى المحتوى", "Skip to content")}
      </a>
      <aside
        aria-label={t("التنقل الرئيسي", "Main navigation")}
        className={`${styles.sidebar} ${menuOpen ? styles.sidebarOpen : ""}`}
      >
        <div className={styles.brand}>
          <span className={styles.logo}>
            <Sparkles size={22} />
          </span>
          <span>
            ZOOKA<span className={styles.brandSub}>STUDIO</span>
          </span>
          <button
            aria-label={t("إغلاق القائمة", "Close menu")}
            className={`${styles.iconButton} ${styles.mobileOnly}`}
            onClick={() => setMenuOpen(false)}
            type="button"
          >
            <X size={20} />
          </button>
        </div>
        <button
          className={styles.newTask}
          onClick={() => setActionsOpen(true)}
          type="button"
        >
          <Plus size={18} /> {t("إنشاء جديد", "Create new")} <span>⌘</span>
        </button>
        <p className={styles.navLabel}>
          {t("مساحتك الإبداعية", "Your creative space")}
        </p>
        <nav>
          {studioNavGroups.map((group) => (
            <div
              aria-labelledby={`studio-nav-${group.id}`}
              className={styles.navGroup}
              key={group.id}
              role="group"
            >
              <p className={styles.navGroupLabel} id={`studio-nav-${group.id}`}>
                {t(group.label, group.labelEn)}
              </p>
              {group.sections.map((id) => {
                const item = studioSections.find((s) => s.id === id);
                if (!item) return null;
                const Icon = sectionIconById[id];
                return (
                  <button
                    aria-current={section === id ? "page" : undefined}
                    className={`${styles.navItem} ${section === id ? styles.navActive : ""}`}
                    key={id}
                    onClick={() => navigate(id)}
                    type="button"
                  >
                    <Icon size={19} />
                    <span>{t(item.label, item.labelEn)}</span>
                    {id === "integrations" && (
                      <small>{CONNECTABLE_INTEGRATION_COUNT}</small>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div className={styles.sideHint}>
          <ShieldCheck size={20} />
          <strong>{t("أنت تتحكم بما يُنفّذ", "You control what runs")}</strong>
          <p>
            {t(
              "راجع الكود والصلاحيات قبل الربط أو النشر.",
              "Review the code and permissions before connecting or publishing."
            )}
          </p>
        </div>
        <div className={styles.sidebarBottom}>
          <Link className={styles.profileLink} href="/settings/account">
            <span className={styles.avatar}>Z</span>
            <span>
              {t("حسابك في Zooka", "Your Zooka account")}
              <small>
                {t("إدارة الحساب والإعدادات", "Account and settings")}
              </small>
            </span>
            <Settings2 size={16} />
          </Link>
          <Link className={styles.backLink} href="/explore">
            {t("اكتشف المنصة", "Explore the platform")}{" "}
            <ArrowUpLeft size={15} />
          </Link>
        </div>
      </aside>
      {(menuOpen || inspectorOpen) && (
        <button
          aria-label={t("إغلاق اللوحة", "Close panel")}
          className={styles.scrim}
          onClick={() => {
            setMenuOpen(false);
            setInspectorOpen(false);
          }}
          type="button"
        />
      )}
      <div className={styles.mainColumn}>
        <header className={styles.topbar}>
          <div className={styles.topbarTitle}>
            <button
              aria-expanded={menuOpen}
              aria-label={t("فتح القائمة", "Open menu")}
              className={`${styles.iconButton} ${styles.mobileOnly}`}
              onClick={() => setMenuOpen(true)}
              type="button"
            >
              <Menu size={21} />
            </button>
            <span className={styles.breadcrumb}>
              Zooka <ChevronLeft size={14} />
            </span>
            <strong>{title}</strong>
          </div>
          <div className={styles.topbarActions}>
            <CommandMenu onNavigate={navigate} />
            <span className={styles.reviewBadge}>
              <span /> {t("نسخة المراجعة", "Review version")}
            </span>
            <button
              aria-expanded={inspectorOpen}
              aria-label={t("تفاصيل النسخة", "Release details")}
              className={styles.iconButton}
              onClick={() => setInspectorOpen(!inspectorOpen)}
              type="button"
            >
              <PanelLeftClose size={20} />
            </button>
            <button
              aria-label={t("الملف الشخصي", "Profile")}
              className={styles.avatarButton}
              onClick={() => navigate("profile")}
              type="button"
            >
              Z
            </button>
          </div>
        </header>
        <main className={styles.main} id="studio-main">
          {notice && (
            <output className={styles.notice}>
              {notice}
              <button
                aria-label={t("إغلاق التنبيه", "Dismiss notice")}
                className={styles.iconButton}
                onClick={() => setNotice("")}
                type="button"
              >
                <X size={16} />
              </button>
            </output>
          )}
          {section === "home" && (
            <>
              <div className={styles.welcome}>
                <span className={styles.eyebrow}>
                  <Sparkles size={16} />{" "}
                  {t("من الفكرة إلى أول نسخة", "From idea to first version")}
                </span>
                <h1>
                  {t("مساحة واحدة.", "One space.")}
                  <br />
                  <span>
                    {t("لاحتمالات أكبر.", "For bigger possibilities.")}
                  </span>
                </h1>
                <p>
                  {t(
                    "خطّط، صمّم، واكتب الكود. كل مشروع يبدأ بخطوة صغيرة.",
                    "Plan, design and write the code. Every project starts with a small step."
                  )}
                </p>
              </div>
              <div className={styles.commandCard}>
                <div className={styles.commandHeading}>
                  <span className={styles.logo}>
                    <Sparkles size={22} />
                  </span>
                  <div>
                    <strong>
                      {t(
                        "ماذا تريد أن تبني اليوم؟",
                        "What do you want to build today?"
                      )}
                    </strong>
                    <p>
                      {t(
                        "ابدأ بقالب حقيقي وعدّله في محرر الكود.",
                        "Start from a real template and edit it in the code editor."
                      )}
                    </p>
                  </div>
                </div>
                <form
                  className={styles.heroComposer}
                  onSubmit={(event) => {
                    event.preventDefault();
                    startFromPrompt();
                  }}
                >
                  <textarea
                    aria-label={t("اكتب طلبك", "Write your request")}
                    className={styles.heroInput}
                    onChange={(event) => setHeroPrompt(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        startFromPrompt();
                      }
                    }}
                    placeholder={t(
                      "اكتب فكرتك… مثال: صفحة هبوط لخدمة تنظيف في دبي",
                      "Describe your idea… For example, a landing page for a cleaning service in Dubai"
                    )}
                    rows={2}
                    value={heroPrompt}
                  />
                  <button
                    aria-label={t(
                      "إرسال الطلب إلى مخطط الوكيل",
                      "Send request to the agent planner"
                    )}
                    className={styles.heroSend}
                    disabled={!heroPrompt.trim()}
                    type="submit"
                  >
                    {t("إرسال", "Send")} <ArrowUpLeft size={18} />
                  </button>
                </form>
                <div className={styles.commandButtons}>
                  <button
                    className={styles.primary}
                    onClick={() => navigate("templates")}
                    type="button"
                  >
                    {t("ابنِ موقعك الأول", "Build your first site")}{" "}
                    <ArrowUpLeft size={18} />
                  </button>
                  <Link className={styles.secondary} href="/?mode=work">
                    {t("افتح مساعد العمل", "Open the work assistant")}{" "}
                    <ExternalLink size={16} />
                  </Link>
                </div>
                <div className={styles.commandFooter}>
                  <span>
                    <Code2 size={14} />{" "}
                    {t("كود قابل للتنزيل", "Downloadable code")}
                  </span>
                  <span>
                    <ShieldCheck size={14} />{" "}
                    {t("معاينة معزولة", "Isolated preview")}
                  </span>
                  <span>{t("لا نشر تلقائي", "No automatic publishing")}</span>
                </div>
              </div>
              <div className={styles.quickGrid}>
                {[
                  {
                    id: "projects" as const,
                    icon: FolderOpen,
                    title: t("مشاريعك", "Your projects"),
                    desc: t(
                      "اجمع أفكارك ونسخك المحلية",
                      "Your ideas and local copies in one place"
                    ),
                    color: "mint",
                  },
                  {
                    id: "templates" as const,
                    icon: LayoutTemplate,
                    title: t("قوالب جاهزة", "Ready templates"),
                    desc: t(
                      "نقطة بداية أسرع لموقعك",
                      "A faster start for your site"
                    ),
                    color: "lilac",
                  },
                  {
                    id: "integrations" as const,
                    icon: Workflow,
                    title: t("اربط أدواتك", "Connect your tools"),
                    desc: t(
                      "اعرف المتاح ومتطلبات الربط",
                      "See what is available and what connecting needs"
                    ),
                    color: "peach",
                  },
                ].map((a) => (
                  <button
                    className={styles.quickCard}
                    key={a.id}
                    onClick={() => navigate(a.id)}
                    type="button"
                  >
                    <span className={`${styles.tileIcon} ${styles[a.color]}`}>
                      <a.icon size={23} />
                    </span>
                    <strong>{a.title}</strong>
                    <span>{a.desc}</span>
                    <ArrowUpLeft className={styles.cardArrow} size={18} />
                  </button>
                ))}
              </div>
              <div className={styles.sectionHeading}>
                <h2>{t("من أين تبدأ؟", "Where to start?")}</h2>
                <button
                  className={styles.textButton}
                  onClick={() => navigate("templates")}
                  type="button"
                >
                  {t("كل القوالب", "All templates")} <ChevronLeft size={16} />
                </button>
              </div>
              <TemplateGrid lang={lang} onOpen={openTemplate} />
              <div className={styles.releaseNote}>
                <Blocks size={22} />
                <div>
                  <strong>
                    {t(
                      "مصممة للعمل الحقيقي، لا للوعود",
                      "Built for real work, not promises"
                    )}
                  </strong>
                  <p>
                    {t(
                      "المشاريع تُحفظ محلياً على متصفحك. المحادثة وربط الأدوات يتطلبان تسجيل الدخول، وحالة كل تكامل تظهر في صفحة التكاملات.",
                      "Projects are saved locally in your browser. Chat and connecting tools need a sign-in, and each integration's status shows on the Integrations page."
                    )}
                  </p>
                </div>
                <span>01</span>
              </div>
            </>
          )}
          {section === "catalog" && (
            <>
              <PageHeading
                eyebrow={t(
                  "كل نقطة بداية في مكان واحد",
                  "Every starting point in one place"
                )}
                title={t("الكتالوج", "Catalog")}
                description={t(
                  "قوالب جاهزة، تكاملات، وأدوات مبنية. ابحث، صنّف، وابدأ من نقطة حقيقية بدل التنقل بين الصفحات.",
                  "Search and filter templates, integrations and built-in tools to find a starting point."
                )}
              />
              <CatalogHub
                lang={lang}
                onNavigate={navigate}
                onUseTemplate={openTemplate}
              />
            </>
          )}

          {section === "projects" && (
            <>
              <PageHeading
                eyebrow={t(
                  "كل فكرة تستحق مساحة",
                  "Every idea deserves a space"
                )}
                title={t("مشاريعك", "Your projects")}
                description={t(
                  "ملفات HTML محفوظة في هذا المتصفح فقط. لا مزامنة سحابية في هذه النسخة.",
                  "HTML files saved in this browser only. No cloud sync in this version."
                )}
              />
              <div className={styles.toolbar}>
                <SearchField
                  value={query}
                  onChange={setQuery}
                  placeholder={t("ابحث عن مشروع…", "Search projects…")}
                />
                <button
                  className={styles.primary}
                  onClick={() => navigate("templates")}
                  type="button"
                >
                  <Plus size={17} /> {t("مشروع جديد", "New project")}
                </button>
              </div>
              <ProjectTransfer
                lang={lang}
                projects={projects}
                ready={loaded}
                onSave={persist}
                onNotice={setNotice}
              />
              {!loaded ? (
                <p>
                  {t("جارٍ قراءة المشاريع المحلية…", "Reading local projects…")}
                </p>
              ) : filteredProjects.length === 0 ? (
                <div className={styles.empty}>
                  <FolderOpen size={40} />
                  <h2>
                    {query
                      ? t("لا توجد نتائج", "No results")
                      : t(
                          "هنا تبدأ حكاية مشروعك",
                          "Your project story starts here"
                        )}
                  </h2>
                  <p>
                    {query
                      ? t("جرّب اسماً آخر.", "Try another name.")
                      : t(
                          "اختر قالباً، عدّل الكود ثم احفظ مشروعك ليظهر هنا.",
                          "Pick a template, edit the code, then save your project to see it here."
                        )}
                  </p>
                  <button
                    className={styles.secondary}
                    onClick={() => navigate("templates")}
                    type="button"
                  >
                    {t("استكشف القوالب", "Explore templates")}{" "}
                    <ArrowUpLeft size={16} />
                  </button>
                </div>
              ) : (
                <div className={styles.quickGrid}>
                  {filteredProjects.map((p) => (
                    <article className={styles.projectCard} key={p.id}>
                      <span className={`${styles.tileIcon} ${styles.mint}`}>
                        <Code2 size={22} />
                      </span>
                      <h2>{p.name}</h2>
                      <p>
                        {t("آخر حفظ:", "Last saved:")}{" "}
                        {new Date(p.updatedAt).toLocaleString(
                          lang === "en" ? "en-US" : "ar"
                        )}
                      </p>
                      <div className={styles.row}>
                        <a
                          className={styles.secondary}
                          href={`/studio/code?project=${encodeURIComponent(p.id)}`}
                        >
                          {t("فتح المحرر", "Open editor")}
                        </a>
                        <button
                          aria-label={`${t("حذف", "Delete")} ${p.name}`}
                          className={styles.iconButton}
                          onClick={() => {
                            if (
                              window.confirm(
                                lang === "en"
                                  ? `Delete “${p.name}” from this browser? This cannot be undone.`
                                  : `حذف «${p.name}» من هذا المتصفح؟ لا يمكن التراجع.`
                              )
                            )
                              persist(
                                projects.filter((item) => item.id !== p.id)
                              );
                          }}
                          type="button"
                        >
                          <Trash2 size={18} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
          {section === "tasks" && <TaskBoard />}
          {section === "agent" && <AgentBrief />}
          {section === "extensions" && (
            <>
              <PageHeading
                eyebrow={t("قابل للتوسّع", "Extensible")}
                title={t("مساحة التطوير", "Developer space")}
                description={t(
                  "أماكن محجوزة لإضافات مستقبلية. ليست ميزات مفعّلة أو وعود مواعيد؛ لن تظهر أزرار تشغيل قبل تنفيذ كل إضافة واختبارها.",
                  "Reserved slots for future extensions. They are not live features or promised dates; no run buttons appear until each extension is built and tested."
                )}
              />
              <div className={styles.quickGrid}>
                {studioExtensionSlots.map((slot) => (
                  <article className={styles.projectCard} key={slot.id}>
                    <Puzzle size={25} />
                    <h2>{slot.title}</h2>
                    <p>{slot.note}</p>
                    <span className={styles.plannedBadge}>
                      {t(
                        "مساحة محجوزة — غير مفعّل",
                        "Reserved slot — not enabled"
                      )}
                    </span>
                  </article>
                ))}
              </div>
              <div className={styles.releaseNote}>
                <ShieldCheck size={22} />
                <p>
                  {t(
                    "تُضاف الصفحات إلى سجل التنقّل ويظهر البحث عنها تلقائياً. التنفيذ والإصدار ما زالا يحتاجان تحديث كود واختبارات؛ هذه المساحة لا تنشئ خدمات آلياً.",
                    "Pages are added to the navigation registry and become searchable automatically. Building and releasing still need a code update and tests; this space creates no services automatically."
                  )}
                </p>
              </div>
            </>
          )}
          {section === "media" && (
            <>
              <PageHeading
                eyebrow={t("أدوات بإذن واضح", "Tools with clear permission")}
                title={t("الصوت وتسجيل الشاشة", "Voice and screen recording")}
                description={t(
                  "إملاء وقراءة من المتصفح وتسجيل ملف من المصدر الذي تختاره. لا اتصال صوتي حي بنموذج، ولا مراقبة للشاشة أو تشغيل خفي.",
                  "Dictation and read-aloud in the browser, and recording a file from the source you choose. No live voice call to a model, no screen monitoring, nothing runs in the background."
                )}
              />
              <VoiceNotebook />
              <ScreenRecorder />
            </>
          )}
          {section === "play" && <Playground />}
          {section === "templates" && (
            <>
              <PageHeading
                eyebrow={t("لا تبدأ من الصفر", "Don't start from zero")}
                title={t("قوالب تصنع انطلاقتك", "Templates that launch you")}
                description={t(
                  "ستة قوالب HTML مستقلة. افتح القالب، غيّر النصوص والألوان، ثم نزّل الكود.",
                  "Six standalone HTML templates. Open one, change the text and colours, then download the code."
                )}
              />
              <TemplateGrid lang={lang} onOpen={openTemplate} />
              <div className={styles.releaseNote}>
                <ShieldCheck size={24} />
                <p>
                  {t(
                    "القوالب تتضمن بيانات توضيحية وعناوين تواصل نموذجية. استبدلها قبل النشر؛ لا تتصل بنماذج دفع أو خدمات خارجية.",
                    "Templates contain sample data and placeholder contact addresses. Replace them before publishing; they connect to no payment forms or external services."
                  )}
                </p>
              </div>
            </>
          )}
          {section === "code" && (
            <>
              <PageHeading
                eyebrow={t("مساحة البناء", "Build space")}
                title={t("الكود، ثم النتيجة", "The code, then the result")}
                description={t(
                  "محرر HTML حقيقي ومعاينة معزولة. لا تُنفَّذ السكربتات ولا تُرسل النماذج ولا تُحمّل موارد خارجية في المعاينة.",
                  "A real HTML editor with an isolated preview. Scripts do not run, forms do not submit and no external resources load in the preview."
                )}
              />
              <div className={styles.editorToolbar}>
                <input
                  aria-label={t("اسم المشروع", "Project name")}
                  className={styles.nameInput}
                  maxLength={100}
                  onChange={(e) => {
                    setProjectName(e.target.value);
                    setDirty(true);
                  }}
                  value={projectName}
                />
                <div className={styles.row}>
                  <button
                    className={styles.secondary}
                    onClick={copyCode}
                    type="button"
                  >
                    <Copy size={16} /> {t("نسخ", "Copy")}
                  </button>
                  <button
                    className={styles.secondary}
                    onClick={download}
                    type="button"
                  >
                    <Download size={16} /> HTML
                  </button>
                  <button
                    className={styles.primary}
                    disabled={!loaded}
                    onClick={saveProject}
                    type="button"
                  >
                    <Check size={16} /> {t("حفظ محلي", "Save locally")}
                  </button>
                  <button
                    className={styles.secondary}
                    disabled={!loaded}
                    onClick={saveToCloud}
                    type="button"
                  >
                    <CheckCheck size={16} />{" "}
                    {t("حفظ في السحابة", "Save to cloud")}
                  </button>
                </div>
              </div>
              <div className={styles.editor}>
                <div className={styles.editorTop}>
                  <div className={styles.segment}>
                    <button
                      disabled={!loaded}
                      aria-pressed={editorTab === "preview"}
                      onClick={() => setEditorTab("preview")}
                      type="button"
                    >
                      <Globe2 size={16} /> {t("المعاينة", "Preview")}
                    </button>
                    <button
                      disabled={!loaded}
                      aria-pressed={editorTab === "code"}
                      onClick={() => setEditorTab("code")}
                      type="button"
                    >
                      <Code2 size={16} /> {t("الكود", "Code")}
                    </button>
                  </div>
                  <div className={styles.row}>
                    <button
                      aria-label={t("عرض سطح المكتب", "Desktop view")}
                      aria-pressed={viewport === "desktop"}
                      className={styles.iconButton}
                      onClick={() => setViewport("desktop")}
                      type="button"
                    >
                      <Monitor size={18} />
                    </button>
                    <button
                      aria-label={t("عرض الجوال", "Mobile view")}
                      aria-pressed={viewport === "mobile"}
                      className={styles.iconButton}
                      onClick={() => setViewport("mobile")}
                      type="button"
                    >
                      <Smartphone size={18} />
                    </button>
                  </div>
                </div>
                {editorTab === "code" ? (
                  <textarea
                    aria-label={t("كود HTML", "HTML code")}
                    className={styles.codeInput}
                    dir="ltr"
                    onChange={(e) => {
                      setCode(e.target.value);
                      setDirty(true);
                    }}
                    spellCheck={false}
                    value={code}
                  />
                ) : (
                  <div
                    className={`${styles.previewWrap} ${viewport === "mobile" ? styles.mobilePreview : ""}`}
                  >
                    <iframe
                      className={styles.sitePreview}
                      referrerPolicy="no-referrer"
                      sandbox=""
                      srcDoc={isolatedHtml(previewCode)}
                      title={t(
                        "معاينة الموقع المعزولة",
                        "Isolated site preview"
                      )}
                    />
                  </div>
                )}
                <div className={styles.editorFooter}>
                  <span>
                    {dirty
                      ? t("تعديلات غير محفوظة", "Unsaved changes")
                      : t("جاهز للتحرير", "Ready to edit")}{" "}
                    · index.html
                  </span>
                  <button
                    className={styles.textButton}
                    onClick={() => {
                      setPreviewCode(code);
                      setEditorTab("preview");
                    }}
                    type="button"
                  >
                    {t("تحديث المعاينة", "Refresh preview")}{" "}
                    <ArrowUpLeft size={16} />
                  </button>
                </div>
              </div>
              <p className={styles.muted}>
                {t(
                  "احفظ أو نزّل تعديلاتك قبل المغادرة. المعاينة ليست متصفحاً بعيداً ولا تستضيف موقعك على الإنترنت.",
                  "Save or download your changes before leaving. The preview is not a remote browser and does not host your site online."
                )}
              </p>
            </>
          )}
          {section === "integrations" && (
            <>
              <PageHeading
                eyebrow={t("أدواتك، في مكان واحد", "Your tools, in one place")}
                title={t("مركز التكاملات", "Integrations hub")}
                description={t(
                  "ابحث عن أدواتك، وافتح إعداد الربط المتاح. لا يعني ظهور أيقونة أن الخدمة متصلة أو أن الوكيل يستطيع تنفيذ كل عملياتها.",
                  "Find your tools and open the available connection setup. An icon here does not mean the service is connected or that the agent can perform all of its operations."
                )}
              />
              <div className={styles.integrationBanner}>
                <ShieldCheck size={28} />
                <div>
                  <strong>
                    {t(
                      "حسابك. صلاحياتك. قرارك.",
                      "Your account. Your permissions. Your call."
                    )}
                  </strong>
                  <p>
                    {t(
                      "الربط يتم من إعدادات مساحة العمل بعد تسجيل الدخول. لا تُدخل توكنات أو أسرار في نسخة المراجعة.",
                      "Connecting happens in workspace settings after signing in. Do not enter tokens or secrets in the review version."
                    )}
                  </p>
                </div>
                <Link className={styles.primary} href="/settings/integrations">
                  {t("افتح مركز الربط الحقيقي", "Open the real connection hub")}{" "}
                  <ExternalLink size={16} />
                </Link>
              </div>
              <div className={styles.toolbar}>
                <SearchField
                  value={query}
                  onChange={setQuery}
                  placeholder={t(
                    "ابحث عن n8n، واتساب، GitHub…",
                    "Search n8n, WhatsApp, GitHub…"
                  )}
                />
                <label className={styles.selectLabel}>
                  {t("التصنيف", "Category")}
                  <select
                    onChange={(e) => setCategory(e.target.value)}
                    value={category}
                  >
                    <option value="all">
                      {t("كل التكاملات", "All integrations")}
                    </option>
                    {Object.entries(PROVIDER_CATEGORIES).map(([id, c]) => (
                      <option key={id} value={id}>
                        {lang === "en" ? c.en : c.ar}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className={styles.integrationGrid}>
                {[
                  ...INTEGRATION_PROVIDERS,
                  ...extraAutomationProviders,
                  ...additionalRequestedProviders,
                ]
                  .filter(
                    (p) =>
                      (category === "all" || category === p.category) &&
                      `${p.name} ${p.nameAr}`
                        .toLocaleLowerCase()
                        .includes(query.toLocaleLowerCase())
                  )
                  .map((p) => {
                    const implemented = implementedConnectionIds.has(p.id);
                    return (
                      <article className={styles.integrationCard} key={p.id}>
                        <div className={styles.integrationHeader}>
                          <span
                            aria-hidden="true"
                            className={styles.providerIcon}
                          >
                            <ProviderIcon id={p.id} />
                          </span>
                          {connectedIds.has(p.id) ? (
                            <span className={styles.connectedBadge}>
                              {t("متصل", "Connected")}
                            </span>
                          ) : (
                            <span
                              className={
                                implemented
                                  ? styles.availableBadge
                                  : styles.plannedBadge
                              }
                            >
                              {implemented
                                ? t(
                                    "مسار ربط متاح",
                                    "Connection setup available"
                                  )
                                : t("غير مفعّل", "Not enabled")}
                            </span>
                          )}
                        </div>
                        <h2>{p.name}</h2>
                        <p>{lang === "en" ? p.description : p.descriptionAr}</p>
                        <span className={styles.providerCategory}>
                          {lang === "en"
                            ? PROVIDER_CATEGORIES[p.category]?.en
                            : PROVIDER_CATEGORIES[p.category]?.ar}
                        </span>
                        {implemented && (
                          <button
                            className={styles.textButton}
                            onClick={() =>
                              setGuideProvider({ id: p.id, name: p.name })
                            }
                            type="button"
                          >
                            {t(
                              "دليل الربط والصلاحيات",
                              "Connection and permissions guide"
                            )}
                          </button>
                        )}
                        {implemented || connectedIds.has(p.id) ? (
                          <Link
                            className={styles.integrationAction}
                            href="/settings/integrations"
                          >
                            {t("فتح إعداد الربط", "Open connection setup")}{" "}
                            <ArrowUpLeft size={17} />
                          </Link>
                        ) : (
                          <button
                            className={styles.integrationAction}
                            onClick={() =>
                              setGuideProvider({ id: p.id, name: p.name })
                            }
                            type="button"
                          >
                            {t("متطلبات التفعيل", "Activation requirements")}{" "}
                            <ChevronLeft size={17} />
                          </button>
                        )}
                      </article>
                    );
                  })}
              </div>
              {![
                ...INTEGRATION_PROVIDERS,
                ...extraAutomationProviders,
                ...additionalRequestedProviders,
              ].some(
                (p) =>
                  (category === "all" || category === p.category) &&
                  `${p.name} ${p.nameAr}`
                    .toLocaleLowerCase()
                    .includes(query.toLocaleLowerCase())
              ) && (
                <div className={styles.empty}>
                  <Search size={30} />
                  <h2>{t("لا توجد نتائج", "No results")}</h2>
                  <p>
                    {t(
                      "جرّب كلمة مختلفة أو غيّر التصنيف.",
                      "Try another word or change the category."
                    )}
                  </p>
                </div>
              )}
            </>
          )}
          {section === "browser" && (
            <>
              <PageHeading
                eyebrow={t(
                  "حدود واضحة، تجربة آمنة",
                  "Clear limits, safe experience"
                )}
                title={t("المتصفح", "Browser")}
                description={t(
                  "المعاينة المحلية متاحة الآن. جلسات المتصفح البعيد التفاعلية تحتاج خدمة تشغيل منفصلة ولم تُربط في هذه النسخة.",
                  "The local preview is available now. Interactive remote browser sessions need a separate service that is not connected in this version."
                )}
              />
              <div className={styles.browserFrame}>
                <div className={styles.browserBar}>
                  <span className={styles.dots}>● ● ●</span>
                  <span>
                    <ShieldCheck size={14} />{" "}
                    {t("لا توجد جلسة متصلة", "No connected session")}
                  </span>
                  <Globe2 size={16} />
                </div>
                <div className={styles.empty}>
                  <span className={`${styles.tileIcon} ${styles.lilac}`}>
                    <Globe2 size={32} />
                  </span>
                  <h2>
                    {t(
                      "متصفح حقيقي، عندما يكون متصلاً فعلاً.",
                      "A real browser, once it is really connected."
                    )}
                  </h2>
                  <p>
                    {t(
                      "لن نعرض لقطات تمثيلية كجلسة حية. المعاينة الحالية تعرض HTML فقط ولا تتصفح الإنترنت.",
                      "We will not show mock screenshots as a live session. The current preview renders HTML only and does not browse the web."
                    )}
                  </p>
                  <button
                    className={styles.primary}
                    onClick={() => navigate("code")}
                    type="button"
                  >
                    {t("فتح معاينة الموقع", "Open site preview")}{" "}
                    <ArrowUpLeft size={17} />
                  </button>
                </div>
              </div>
              <div className={styles.checklist}>
                <h2>
                  {t(
                    "ما يلزم لتفعيل الجلسات البعيدة",
                    "What remote sessions need"
                  )}
                </h2>
                {[
                  t(
                    "خدمة متصفح معزولة لكل مستخدم مع وقت انتهاء محدد.",
                    "An isolated browser service per user, with a fixed expiry."
                  ),
                  t(
                    "بث حي وآلية تحكم، مع حماية الشبكة وبيانات تسجيل الدخول.",
                    "A live stream and controls, with network and sign-in data protected."
                  ),
                  t(
                    "موافقة قبل إرسال نماذج أو تنفيذ عمليات شراء أو نشر.",
                    "Approval before submitting forms, purchasing or publishing."
                  ),
                  t(
                    "سجل إجراءات وحدود استخدام وفصل تام بين حسابات المستخدمين.",
                    "An action log, usage limits and full separation between user accounts."
                  ),
                ].map((item) => (
                  <p key={item}>
                    <ShieldCheck size={18} />
                    {item}
                  </p>
                ))}
              </div>
            </>
          )}
          {section === "profile" && (
            <>
              <PageHeading
                eyebrow={t("هويتك ومساحتك", "Your identity and space")}
                title={t("الملف الشخصي", "Profile")}
                description={t(
                  "هذه صفحة مراجعة عامة؛ لا تعرض بيانات حسابك الحقيقي ولا تحمل أسرار مساحة العمل.",
                  "This is a public review page: it shows none of your real account data and holds no workspace secrets."
                )}
              />
              <div className={styles.profileCard}>
                <span className={styles.largeAvatar}>Z</span>
                <div>
                  <span className={styles.eyebrow}>ZOOKA CREATOR</span>
                  <h2>{t("مساحتك، بطريقتك.", "Your space, your way.")}</h2>
                  <p>
                    {t(
                      "إدارة الحساب والفريق والاشتراك من الإعدادات الآمنة الحالية.",
                      "Manage the account, team and subscription from the existing secure settings."
                    )}
                  </p>
                </div>
              </div>
              <div className={styles.settingsGrid}>
                {[
                  {
                    title: t("الحساب والخصوصية", "Account and privacy"),
                    desc: t(
                      "بيانات الحساب وخيارات الخصوصية",
                      "Account details and privacy options"
                    ),
                    href: "/settings/account",
                    icon: UserRound,
                  },
                  {
                    title: t("مساحة العمل والفريق", "Workspace and team"),
                    desc: t(
                      "إعدادات المساحة وإدارة الأعضاء",
                      "Workspace settings and members"
                    ),
                    href: "/workspace",
                    icon: Blocks,
                  },
                  {
                    title: t("الباقة والاستخدام", "Plan and usage"),
                    desc: t(
                      "الاشتراك وحدود الاستخدام",
                      "Subscription and usage limits"
                    ),
                    href: "/workspace/billing",
                    icon: CheckCheck,
                  },
                  {
                    title: t(
                      "التكاملات والصلاحيات",
                      "Integrations and permissions"
                    ),
                    desc: t(
                      "إدارة الاتصالات من حسابك الفعلي",
                      "Manage connections from your real account"
                    ),
                    href: "/settings/integrations",
                    icon: Cable,
                  },
                ].map((s) => (
                  <Link
                    className={styles.settingCard}
                    href={s.href}
                    key={s.href}
                  >
                    <s.icon size={24} />
                    <div>
                      <strong>{s.title}</strong>
                      <p>{s.desc}</p>
                    </div>
                    <ArrowUpLeft size={18} />
                  </Link>
                ))}
              </div>
              <div className={styles.releaseNote}>
                <ShieldCheck size={22} />
                <p>
                  {t(
                    "ستحتاج تسجيل الدخول لفتح الإعدادات. المشاريع التجريبية تبقى على هذا المتصفح، ولا تشاركها نسخة المراجعة مع أي حساب آخر.",
                    "You will need to sign in to open settings. Trial projects stay in this browser, and the review version shares them with no other account."
                  )}
                </p>
              </div>
            </>
          )}
        </main>
        <nav
          aria-label={t("روابط المنصة", "Platform links")}
          className={styles.platformLinks}
        >
          <Link href="/explore">
            {t("اكتشف المنصة", "Explore the platform")}
          </Link>
          <Link href="/platform-readiness">
            {t("الجاهزية والحدود", "Readiness and limits")}
          </Link>
          <Link href="/pricing">{t("الباقات", "Plans")}</Link>
          <Link href="/login">{t("المحادثة والحساب", "Chat and account")}</Link>
          <Link href="/contact">{t("تواصل", "Contact")}</Link>
        </nav>
        <footer className={styles.footer}>
          <span>ZOOKA STUDIO / REVIEW 01</span>
          <span>
            {t(
              "مساحة للإبداع، بحدود واضحة.",
              "A space to create, with clear limits."
            )}
          </span>
        </footer>
      </div>
      {inspectorOpen && (
        <aside
          aria-label={t("تفاصيل النسخة", "Release details")}
          className={styles.inspector}
        >
          <div className={styles.sectionHeading}>
            <h2>{t("تفاصيل النسخة", "Release details")}</h2>
            <button
              aria-label={t("إغلاق التفاصيل", "Close details")}
              className={styles.iconButton}
              onClick={() => setInspectorOpen(false)}
              type="button"
            >
              <X size={18} />
            </button>
          </div>
          <span className={`${styles.tileIcon} ${styles.mint}`}>
            <Sparkles size={24} />
          </span>
          <h3>{t("تجربة قبل الإطلاق", "Pre-launch trial")}</h3>
          <p>
            {t(
              "نسخة مستقلة للمراجعة، لا تستبدل المحادثة الحالية.",
              "A separate review version; it does not replace the current chat."
            )}
          </p>
          <hr />
          <h3>{t("متاح للتجربة", "Available to try")}</h3>
          {[
            t("قوالب HTML قابلة للتعديل", "Editable HTML templates"),
            t("معاينة معزولة وجوال", "Isolated and mobile preview"),
            t(
              "حفظ المشاريع محلياً وتنزيلها",
              "Save projects locally and download them"
            ),
            t("بحث وتصنيف التكاملات", "Search and filter integrations"),
          ].map((s) => (
            <p className={styles.row} key={s}>
              <Check size={16} />
              {s}
            </p>
          ))}
          <hr />
          <h3>{t("لم يُفعّل بعد", "Not enabled yet")}</h3>
          <p>
            {t(
              "المتصفح البعيد، النشر الآلي، موصلات التواصل الاجتماعي ومزامنة المشاريع السحابية.",
              "Remote browser, automatic publishing, social media connectors and cloud project sync."
            )}
          </p>
          <Link className={styles.secondary} href="/settings/integrations">
            {t("الإعدادات الحقيقية", "Real settings")}{" "}
            <ExternalLink size={16} />
          </Link>
        </aside>
      )}
      {guideProvider && (
        <ProviderGuide
          provider={guideProvider}
          onClose={() => setGuideProvider(null)}
        />
      )}
      {actionsOpen && (
        <dialog
          ref={createDialog}
          className={styles.modalBackdrop}
          onClose={() => setActionsOpen(false)}
          aria-labelledby="create-title"
        >
          <section className={styles.actionSheet}>
            <div className={styles.sectionHeading}>
              <h2 id="create-title">
                {t("ماذا تريد أن تبدأ؟", "What do you want to start?")}
              </h2>
              <button
                aria-label={t("إغلاق", "Close")}
                className={styles.iconButton}
                onClick={() => setActionsOpen(false)}
                type="button"
              >
                <X size={22} />
              </button>
            </div>
            <p className={styles.muted}>
              {t(
                "خطوتك التالية، بدون تعقيد.",
                "Your next step, without complexity."
              )}
            </p>
            {[
              {
                id: "tasks" as const,
                icon: ClipboardList,
                title: t("مهمة جديدة", "New task"),
                desc: t(
                  "قائمة يدوية محلية لتنظيم عملك",
                  "A local manual list to organise your work"
                ),
              },
              {
                id: "play" as const,
                icon: Gamepad2,
                title: t("استراحة وإبداع", "Break and create"),
                desc: t(
                  "ألعاب محلية وتحديات أفكار",
                  "Local games and idea challenges"
                ),
              },
              {
                id: "templates" as const,
                icon: LayoutTemplate,
                title: t("موقع من قالب", "Site from a template"),
                desc: t(
                  "اختر قالباً وعدّل كوده فوراً",
                  "Pick a template and edit its code right away"
                ),
              },
              {
                id: "code" as const,
                icon: Code2,
                title: t("تحرير كود ومعاينته", "Edit and preview code"),
                desc: t(
                  "HTML قابل للتحرير والتنزيل",
                  "Editable, downloadable HTML"
                ),
              },
              {
                id: "integrations" as const,
                icon: Cable,
                title: t("ربط أداة", "Connect a tool"),
                desc: t(
                  "استكشف الأدوات ومسارات الربط",
                  "Explore tools and how to connect them"
                ),
              },
            ].map((a) => (
              <button
                className={styles.sheetAction}
                key={a.id}
                onClick={() => {
                  setActionsOpen(false);
                  navigate(a.id);
                }}
                type="button"
              >
                <a.icon size={25} />
                <span>
                  <strong>{a.title}</strong>
                  <small>{a.desc}</small>
                </span>
                <ArrowUpLeft size={19} />
              </button>
            ))}
            <Link className={styles.sheetAction} href="/">
              <Sparkles size={25} />
              <span>
                <strong>{t("محادثة جديدة", "New chat")}</strong>
                <small>
                  {t(
                    "الانتقال إلى تطبيق المحادثة الحالي",
                    "Go to the current chat app"
                  )}
                </small>
              </span>
              <ArrowUpRight size={19} />
            </Link>
          </section>
        </dialog>
      )}
    </div>
  );
}

function PageHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <header className={styles.pageHeading}>
      <span className={styles.eyebrow}>{eyebrow}</span>
      <h1>{title}</h1>
      <p>{description}</p>
    </header>
  );
}
function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <label className={styles.search}>
      <Search size={18} />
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
function TemplateGrid({
  onOpen,
  lang,
}: {
  onOpen: (id: string) => void;
  lang: "ar" | "en";
}) {
  const t = (ar: string, en: string) => (lang === "en" ? en : ar);
  return (
    <div className={styles.templateGrid}>
      {getStudioTemplateCards(lang).map((template, index) => (
        <div className={styles.templateCard} key={template.id}>
          <button
            className={styles.templateCardMain}
            onClick={() => onOpen(template.id)}
            type="button"
          >
            <div
              className={styles.templateArtwork}
              style={{ background: template.color }}
            >
              <span>0{index + 1} / ZOOKA TEMPLATE</span>
              <strong>
                {
                  [
                    t("فكرتك،\nبصوت أوضح.", "Your idea,\nheard clearly."),
                    t(
                      "أعمال تتحدث\nعن نفسها.",
                      "Work that\nspeaks for itself."
                    ),
                    t(
                      "انطلق نحو\nشيء أكبر.",
                      "Launch toward\nsomething bigger."
                    ),
                    t("تعلّم،\nثم جرّب.", "Learn,\nthen try."),
                    t(
                      "أفكار تلتقي،\nومشاريع تبدأ.",
                      "Ideas meet,\nprojects begin."
                    ),
                    t("استراحة،\nبمذاق مختلف.", "A break,\nwith a twist."),
                  ][index]
                }
              </strong>
              <div className={styles.artworkLines}>
                <i />
                <i />
                <i />
              </div>
              <span className={styles.artworkArrow}>
                <ArrowUpLeft size={24} />
              </span>
            </div>
            <div className={styles.templateInfo}>
              <span>{template.category} / HTML + CSS</span>
              <h3>{template.title}</h3>
              <p>{template.description}</p>
              <strong>
                {t("استخدم القالب", "Use template")} <ArrowUpLeft size={16} />
              </strong>
            </div>
          </button>
          <div className={styles.templateActions}>
            <a
              className={styles.templateChatAction}
              href={`/?template=${encodeURIComponent(template.id)}`}
            >
              <Sparkles size={14} />
              {t("عدّل في الشات", "Edit in chat")}
            </a>
            <a
              className={styles.templateActionsLink}
              href="/settings/integrations"
            >
              <ExternalLink size={14} />
              {t("التكاملات", "Integrations")}
            </a>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Sandbox denies scripts/forms/popups; CSP additionally prevents network exfiltration. */
function isolatedHtml(html: string) {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'">${html.replace(/<!doctype[^>]*>/gi, "")}`;
}
