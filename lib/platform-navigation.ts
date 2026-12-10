/** Product entry points, not claims of account connection or service uptime. */
export const platformAreas = [
  {
    id: "studio",
    href: "/studio",
    ar: "مساحة الإبداع",
    en: "Creative workspace",
    arDescription: "مشاريع HTML محلية، معاينة معزولة وأدوات بناء.",
    enDescription: "Local HTML projects, isolated previews and building tools.",
    arState: "أدوات محلية",
    enState: "Local tools",
  },
  {
    id: "templates",
    href: "/studio/templates",
    ar: "مكتبة القوالب",
    en: "Template library",
    arDescription: "ستة قوالب قابلة للتعديل والتنزيل، من الأعمال إلى التعليم.",
    enDescription:
      "Six editable, downloadable templates for business and learning.",
    arState: "قابل للتجربة",
    enState: "Try it",
  },
  {
    id: "tasks",
    href: "/studio/tasks",
    ar: "المهام والمشاريع",
    en: "Tasks and projects",
    arDescription: "خطّط وحدّد الأولوية والحالة، مع حفظ على متصفحك.",
    enDescription: "Plan priorities and status, saved in your browser.",
    arState: "يدوي، بلا تنفيذ آلي",
    enState: "Manual, not automated",
  },
  {
    id: "play",
    href: "/studio/play",
    ar: "استراحة وإبداع",
    en: "Play and create",
    arDescription: "اختبار معرفة، لعبة لشخصين وتحديات أفكار جاهزة.",
    enDescription:
      "A knowledge quiz, local two-player game and creative prompts.",
    arState: "بلا بث خارجي",
    enState: "No external streaming",
  },
  {
    id: "integrations",
    href: "/studio/integrations",
    ar: "مركز التكاملات",
    en: "Integration center",
    arDescription:
      "كتالوج الأدوات ومتطلبات الربط الموثقة وحالات جاهزية التنفيذ.",
    enDescription:
      "Tool catalog, documented prerequisites and implementation readiness.",
    arState: "الربط يتطلب تفويضاً",
    enState: "Authorization required",
  },
  {
    id: "account",
    href: "/settings/account",
    ar: "حسابك وفريقك",
    en: "Account and team",
    arDescription: "الحساب والخصوصية، مع إعدادات منفصلة للمساحة والفوترة.",
    enDescription: "Account and privacy, with workspace and billing settings.",
    arState: "يتطلب تسجيل الدخول",
    enState: "Sign-in required",
  },
] as const;

export const readinessItems = [
  {
    ar: "القوالب والمحرر",
    en: "Templates and editor",
    arState: "متاحة محلياً",
    enState: "Available locally",
    arDetail:
      "تحرير HTML وحفظ وتنزيل واستيراد ونسخ احتياطية. الملفات لا تُرفع للخادم، والمعاينة تمنع السكربتات والموارد الخارجية.",
    enDetail:
      "Edit, save, download, import and back up HTML. Files stay local; preview blocks scripts and external resources.",
  },
  {
    ar: "الذكاء الاصطناعي والمحادثة",
    en: "AI and chat",
    arState: "بحسب المساحة والمزود",
    enState: "Workspace and provider dependent",
    arDetail:
      "المحادثة والمستندات المحفوظة متاحة بعد تسجيل الدخول. راجع نتيجة الطلب وحالة الحفظ، وأعد فتح المستند للتأكد من التعديلات. تشغيل الأدوات يعتمد على صلاحياتك وخطتك وجاهزية المزود.",
    enDetail:
      "Signed-in workspaces support chat and saved documents. Check each request result and save status, then reopen a document to verify edits. Tool execution depends on permissions, plan limits and provider readiness.",
  },
  {
    ar: "الموصلات",
    en: "Connectors",
    arState: "تحقق لكل حساب",
    enState: "Verify each account",
    arDetail:
      "تعرض إعدادات الموصلات حالة حسابك واختبار الاتصال. حفظ بيانات الاتصال وحده لا يثبت نجاحه؛ وحالة «تم التحقق» لا تثبت تنفيذ كل إجراء. الخدمات غير المعدّة والقدرات القادمة تظهر منفصلة.",
    enDetail:
      "Connection settings show your account status and offer a connection test. Saved credentials alone do not prove a connection works; Verified does not prove every action has run. Unconfigured services and coming-soon capabilities are listed separately.",
  },
  {
    ar: "المتصفح البعيد",
    en: "Remote browser",
    arState: "يتطلب فحص خدمة التنفيذ",
    enState: "Execution service check required",
    arDetail:
      "معاينة HTML المعزولة تختلف عن جلسة المتصفح البعيد. راجع جاهزية خدمة التنفيذ في مساحة المتصفح قبل بدء جلسة؛ وتظل صلاحيات الحساب وعزل مساحة العمل مطلوبة.",
    enDetail:
      "An isolated HTML preview is separate from a remote browser session. Check the execution service in the browser workspace before starting a session; account authorization and workspace isolation still apply.",
  },
  {
    ar: "الاستضافة والنطاق",
    en: "Hosting and domain",
    arState: "حالة النشر منفصلة",
    enState: "Check the deployment separately",
    arDetail:
      "هذه الصفحة ليست مراقبة حية. تحقق من حالة النشر وسجلات التشغيل عند حدوث مشكلة؛ استجابة النطاق عبر HTTPS وحدها لا تثبت سلامة الدخول أو الحفظ أو الموصلات.",
    enDetail:
      "This page is not a live monitor. Check deployment status and runtime logs when investigating a problem; an HTTPS response alone does not validate sign-in, saving or connectors.",
  },
  {
    ar: "النشر والتخزين السحابي",
    en: "Publishing and cloud storage",
    arState: "غير مفعّلة في الاستوديو",
    enState: "Not enabled in Studio",
    arDetail:
      "محرر HTML في الاستوديو يحفظ المشاريع والنسخ الاحتياطية غير المشفّرة في المتصفح، ولا ينشرها أو يزامنها سحابياً تلقائياً. مستندات مساحة العمل لها مسار حفظ مستقل.",
    enDetail:
      "The Studio HTML editor saves local projects and unencrypted backups in this browser, without automatic publishing or cloud sync. Workspace documents use a separate save flow.",
  },
] as const;
