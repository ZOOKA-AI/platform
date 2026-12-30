import type { Lang } from "@/lib/i18n";

// Edited public summaries of successful production releases. Never import
// deployment logs, personal data, previews or unreleased commit messages.
interface Text {
  title: string;
  summary: string;
  body: string[];
}
interface Article {
  slug: string;
  published: string;
  revisions: string[];
  ar: Text;
  en: Text;
}
const articles: Article[] = [
  {
    slug: "reliable-releases",
    published: "2026-12-25T02:00:59Z",
    revisions: ["4b0b31bc", "5c004c62"],
    ar: {
      title: "كيف نختبر نسخة زوكا قبل وصولها إليك؟",
      summary: "تبدأ تجربة تحديث أكثر استقرارًا من طريقة تجهيز النسخة وفحصها.",
      body: [
        "يمكن أن يعمل التطبيق على جهاز المطوّر ثم يتعطل أثناء تجهيزه للنشر بسبب اختلاف إصدار إحدى الأدوات. أصبح فحص البناء يستخدم نسخ حزم محدّدة في ملف ثابت، حتى يُعاد الاختبار في ظروف أقرب إلى بيئة النشر.",
        "راجعنا أيضًا ملاحظات جودة الكود في اختبارات القبول. عند استخدام زوكا، لا تحتاج إلى إعادة إنشاء حسابك أو نقل مشاريعك مع كل إصدار. احفظ العمل المفتوح قبل تحديث الصفحة.",
      ],
    },
    en: {
      title: "How we check a release before it reaches you",
      summary:
        "More consistent builds start with the tools that prepare each release.",
      body: [
        "Different dependency versions can make a build fail after the same code worked elsewhere. The build check now uses a locked dependency list, making it easier to repeat under consistent conditions.",
        "We also addressed code quality findings in the acceptance checks. Existing accounts and projects stay in place when you refresh. Save work in progress before reloading.",
      ],
    },
  },
  {
    slug: "admin-on-mobile",
    published: "2026-12-24T13:51:34Z",
    revisions: ["f71266be"],
    ar: {
      title: "مساحة أكبر لإدارة العمل من الهاتف",
      summary:
        "أصبحت خيارات التنقّل الثانوية في لوحة الإدارة قابلة للطي على الشاشات الصغيرة.",
      body: [
        "عند متابعة الإدارة من الهاتف، كانت خيارات التنقّل الثانوية تشغل مساحة من شاشة العمل. أصبح بإمكانك إخفاؤها لقراءة التفاصيل، ثم فتحها عندما تحتاج إلى الانتقال لقسم آخر.",
        "افتح لوحة الإدارة من حساب يملك الصلاحية، وجرّب طي القائمة لعرض المحتوى. طيّ القائمة يغيّر ترتيب الشاشة فقط، وتظل صلاحيات الفريق كما هي.",
      ],
    },
    en: {
      title: "More room for administration on mobile",
      summary: "Secondary navigation can now collapse on smaller screens.",
      body: [
        "On a phone, navigation could leave little room for the information you came to read. Collapse secondary navigation in the admin panel to focus on the current page.",
        "Open the panel from an authorized account and expand the menu whenever you need another section. The layout change leaves access permissions untouched.",
      ],
    },
  },
  {
    slug: "protecting-self-hosted-workspaces",
    published: "2026-12-24T13:03:19Z",
    revisions: ["3a8a137e"],
    ar: {
      title: "حماية نسخ العمل في الاستضافة الذاتية",
      summary:
        "ما الذي تغيّر في النسخ الاحتياطي وإعداد الخدمات لفرق الاستضافة الذاتية؟",
      body: [
        "أضفنا دعم تشفير النسخ الاحتياطية في أدوات الاستضافة الذاتية، وضيّقنا نطاق الوصول الافتراضي لبعض الخدمات المحلية. يهم هذا التغيير الفرق التي تُدير المنصة على خوادمها.",
        "احتفظ بمفاتيح الاستعادة في مكان مستقل وآمن، واختبر الاسترجاع في بيئة منفصلة قبل الاعتماد على النسخة. وجود أداة النسخ وحده لا يثبت نجاح استعادة بيانات مساحة بعينها.",
      ],
    },
    en: {
      title: "Protecting backups on self-hosted workspaces",
      summary:
        "Encrypted backups and narrower defaults for teams running their own servers.",
      body: [
        "Self-hosting tools gained encrypted backup support and tighter defaults for local services. This release is aimed at teams operating their own infrastructure.",
        "Keep recovery keys in a separate secure location. Rehearse recovery in an isolated environment before relying on a particular backup.",
      ],
    },
  },
  {
    slug: "consistent-public-identity",
    published: "2026-12-24T10:19:49Z",
    revisions: ["5f7b0e75"],
    ar: {
      title: "توحيد اسم الجهة في صفحات زوكا",
      summary: "مراجعة الاسم العربي المعتمد عند عرض معلومات المنصة.",
      body: [
        "يظهر اسم الجهة المشغلة للمنصة في صفحات قانونية مختلفة. جمعنا الصيغة العربية المعتمدة في مصدر واحد لتقليل اختلاف الكتابة بين هذه الصفحات.",
        "أضفنا فحصًا أثناء تجهيز الإصدار للتأكد من توفر بيانات الهوية المطلوبة. تظل البيانات الخاصة خارج أخبار الإصدارات. عند الحاجة إلى معلومات التعاقد، راجع صفحة الشروط الحالية.",
      ],
    },
    en: {
      title: "Consistent operator details across Zooka",
      summary: "A review of the Arabic name used on public legal pages.",
      body: [
        "Different spellings can make it hard to identify the operator of a service. The approved Arabic name now comes from a shared source across legal pages.",
        "A release check confirms that the required identity information is available. Private details stay out of release articles. For contractual information, refer to the current terms.",
      ],
    },
  },
  {
    slug: "profile-and-connection-status",
    published: "2026-12-24T08:51:11Z",
    revisions: ["2a33cb19"],
    ar: {
      title: "عندما يتعذّر فحص الاتصال بحسابك",
      summary: "كيف تفرّق بين انقطاع الربط وتعذّر قراءة حالته؟",
      body: [
        "قد يفشل طلب قراءة حالة موصل بسبب انقطاع الشبكة. تميّز الإعدادات الآن بين الربط غير المتاح والحالة التي تعذّر التحقق منها. أعد الفحص بعد استقرار الاتصال قبل فصل الحساب.",
        "تحسّن أيضًا التعامل مع تعديلات الملف الشخصي عند تعثّر الحفظ. تأكد من ظهور التغيير بعد الحفظ، وأعد المحاولة إذا ظهر تنبيه.",
      ],
    },
    en: {
      title: "When a connection check is unavailable",
      summary:
        "A failed status check and a disconnected account have different remedies.",
      body: [
        "A brief network interruption can prevent a connection check from finishing. Settings now distinguish an unknown state from a disconnected integration. Retry the check before disconnecting your account.",
        "Profile edits are easier to recover after a failed save. Check the updated profile after saving and retry if you see a warning.",
      ],
    },
  },
  {
    slug: "browser-component-maintenance",
    published: "2026-12-24T08:07:58Z",
    revisions: ["eaab8784", "18b5fab1", "70899635", "2733b252"],
    ar: {
      title: "ما الذي يتغيّر في تحديثات الصيانة؟",
      summary: "أربع دفعات صيانة شملت مكتبات المتصفح ومعالجة صفحات الويب.",
      body: [
        "تستخدم المنصة مكتبات صغيرة لقراءة ملفات تعريف الارتباط وتحليل بنية صفحات الويب. حدّثنا عددًا من هذه المكتبات، ومنها js-cookie وparse5، ضمن صيانة المكوّنات التي تعتمد عليها زوكا.",
        "قد يظل شكل الشاشة كما هو بعد تحديث الصيانة. عند ظهور إشعار بتوفّر نسخة جديدة، احفظ أي مسودة مفتوحة ثم أعد تحميل الصفحة للحصول على الملفات المحدّثة.",
      ],
    },
    en: {
      title: "What changes in a maintenance release?",
      summary:
        "Four updates covered browser libraries and web page processing.",
      body: [
        "Zooka uses small libraries to read browser cookies and interpret the structure of web pages. These releases updated several dependencies, including js-cookie and parse5.",
        "The interface may look the same after maintenance. When a new version becomes available, save your drafts and reload to receive the updated files.",
      ],
    },
  },
  {
    slug: "task-evidence-and-media",
    published: "2026-12-24T04:25:42Z",
    revisions: ["5f4e6965", "5bd6e783"],
    ar: {
      title: "متابعة نتائج مهام الوكيل وفحص الوسائط",
      summary:
        "تحسينات تساعدك على معرفة نتيجة المهمة والمرحلة التي توقفت عندها.",
      body: [
        "احتفظنا بأدلة استخدام الأدوات عند معالجة نتائج الوكيل، وأصبح تتبّع مرحلة تعثّر المجدول أوضح لفريق التشغيل. عند مراجعة مهمة، طابق النتيجة المسجّلة مع الأثر المتوقع في خدمتك.",
        "أضفنا حدودًا لوقت فحص الوسائط حتى لا ينتظر العمل ملفًا غير قابل للقراءة إلى أجل غير محدد. إذا تعذّر فحص ملف، تأكد من صيغته قبل تكرار المحاولة.",
      ],
    },
    en: {
      title: "Following task results and media checks",
      summary:
        "Better evidence for agent actions and clearer stages for scheduling failures.",
      body: [
        "Tool evidence is preserved when agent results are processed. Operators also get more detail about the stage of a scheduling failure. Compare a recorded result with the outcome in your service.",
        "Media inspection now has a time limit. If a file cannot be checked, review its format before trying again.",
      ],
    },
  },
];
export function listReleaseArticles(lang: Lang) {
  return articles
    .map(({ slug, published, ...entry }) => ({
      slug,
      published,
      ...entry[lang],
    }))
    .sort((a, b) => b.published.localeCompare(a.published));
}
export function formatReleaseDate(value: string, lang: Lang) {
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-AE" : "en-GB", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(value));
}
