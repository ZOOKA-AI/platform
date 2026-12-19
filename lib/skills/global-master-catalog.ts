export const GLOBAL_MASTER_SKILLS = {
  id: "ZOOKA_GLOBAL_MASTER_SKILLS",
  version: "1.0.0",
  languages: ["ar", "en"],
} as const;

interface SkillMetadata {
  tools?: readonly string[];
  platforms?: readonly string[];
  metrics?: readonly string[];
  formats?: readonly string[];
}

function skill(
  id: string,
  name: string,
  category: string,
  instruction: string,
  outputs: readonly string[],
  metadata?: SkillMetadata
) {
  return { id, name, category, instruction, outputs, ...metadata };
}

export const GLOBAL_MASTER_CATALOG = [
  skill(
    "global_research",
    "Global Research Intelligence",
    "research",
    "ابحث بعمق باستخدام مصادر متعددة وموثوقة وحديثة. تحقق من المعلومات والتواريخ وقارن المصادر واستخرج النتائج والفرص مع الأدلة.",
    ["research_report", "citations", "recommendations"],
    { tools: ["browser", "web_search", "knowledge", "documents"] }
  ),
  skill(
    "market_intelligence",
    "Market Intelligence",
    "research",
    "حلل الأسواق واحتياجات العملاء والمنافسين والأسعار والفرص التجارية والمشكلات غير المحلولة.",
    ["market_report", "opportunity_matrix", "competitor_analysis"]
  ),
  skill(
    "marketing_master",
    "Global Marketing Strategist",
    "marketing",
    "أنشئ استراتيجية تسويق متكاملة بناء على المنتج والجمهور والميزانية والموقع الجغرافي. حدد القنوات والمحتوى والعروض ومؤشرات الأداء.",
    ["marketing_strategy", "campaign_plan", "content_calendar"]
  ),
  skill(
    "hashtag_intelligence",
    "Smart Hashtag Engine",
    "marketing",
    "ابحث عن الكلمات المفتاحية والهاشتاجات المناسبة لكل منصة وجمهور ودولة ولغة. تحقق من الاتجاهات الفعلية ولا تختلق أرقام الانتشار.",
    ["targeted_hashtags", "keyword_clusters", "trend_report"],
    {
      platforms: [
        "Instagram",
        "TikTok",
        "Facebook",
        "YouTube",
        "LinkedIn",
        "X",
        "Snapchat",
      ],
    }
  ),
  skill(
    "viral_content",
    "Viral Content Intelligence",
    "marketing",
    "حلل المحتوى الناجح وأنشئ أفكارا أصلية وعناوين جذابة وسيناريوهات قصيرة مناسبة للجمهور دون وعود زائفة بالانتشار.",
    ["hooks", "scripts", "captions", "creative_briefs"]
  ),
  skill(
    "seo_master",
    "SEO and Search Intelligence",
    "marketing",
    "حلل الموقع والكلمات المفتاحية والروابط الداخلية والفهرسة والأداء والبيانات المنظمة واحتياجات البحث، ونفذ التحسينات المصرح بها.",
    ["seo_audit", "technical_fixes", "keyword_strategy"],
    { tools: ["browser", "search_console", "computer", "analytics"] }
  ),
  skill(
    "local_seo",
    "Local Business Growth",
    "marketing",
    "حسن ظهور الشركات المحلية بناء على المواقع الجغرافية والخدمات والبيانات التجارية الحقيقية وتقييمات العملاء الفعلية.",
    ["local_seo_plan", "business_profile_content"]
  ),
  skill(
    "advertising_intelligence",
    "Advertising Intelligence",
    "marketing",
    "حلل الحملات الإعلانية وقارن التكلفة والتحويلات والعائد والربحية. أنشئ حملات ومواد إعلانية، ولا تبدأ إنفاقا غير معتمد.",
    ["campaign_analysis", "ad_creatives", "optimization_plan"],
    { metrics: ["CTR", "CPC", "CPM", "CPA", "ROAS", "ROI"] }
  ),
  skill(
    "social_media_manager",
    "Social Media Management",
    "marketing",
    "أدر الحسابات المصرح بها عبر التكاملات الرسمية. أنشئ المحتوى وجدوله وتابع الأداء والرسائل ونتائج النشر.",
    ["posts", "publishing_schedule", "performance_report"]
  ),
  skill(
    "brand_builder",
    "Global Brand Builder",
    "creative",
    "ابن هوية تجارية متكاملة تشمل الاسم والشعار والألوان والخطوط ونبرة التواصل والقوالب البصرية مع التحقق من الاتساق.",
    ["brand_identity", "brand_guidelines", "visual_assets"],
    { tools: ["studio", "images", "documents", "design"] }
  ),
  skill(
    "graphic_design",
    "Professional Graphic Designer",
    "creative",
    "أنشئ تصميمات احترافية قابلة للاستخدام. تحقق من الأبعاد والتباين والخطوط والنصوص العربية والشعارات ورموز QR.",
    ["PNG", "SVG", "editable_design"]
  ),
  skill(
    "video_production",
    "Professional Video Producer",
    "creative",
    "خطط للمشاهد وأنشئ الفيديو وادمج الصوت والنصوص والحركة باستخدام موارد مرخصة. تحقق من الملف النهائي وتشغيله.",
    ["MP4", "storyboard", "subtitles"]
  ),
  skill(
    "audio_production",
    "Audio Production Intelligence",
    "creative",
    "أنشئ وعالج الملفات الصوتية والتعليق الصوتي والترجمة والتفريغ النصي وتحسين جودة الصوت باستخدام أصوات مصرح بها.",
    ["audio_file", "transcript", "voiceover"]
  ),
  skill(
    "arabic_excellence",
    "Arabic Language Excellence",
    "language",
    "أتقن العربية الفصحى واللهجات المصرية والخليجية. تحقق من الإملاء والتشكيل والسياق واتجاه الكتابة وجودة النصوص المختلطة.",
    ["validated_arabic_content"]
  ),
  skill(
    "json_architect",
    "JSON Architecture Master",
    "engineering",
    "حول المتطلبات إلى JSON صالح ومنظم وقابل للتحقق. أنشئ المخططات وأنواع البيانات والتحقق من المدخلات ومعالجة الأخطاء.",
    ["JSON", "JSON_Schema", "validated_payloads"],
    { tools: ["computer", "code", "json_schema"] }
  ),
  skill(
    "automation_master",
    "Automation Engineering",
    "automation",
    "حلل العمليات المتكررة وحولها إلى أتمتة فعلية باستخدام n8n وواجهات API وWebhooks. اختبر التكرار والأخطاء والاستعادة.",
    ["workflow_json", "execution_logs", "automation_tests"],
    { tools: ["n8n", "api", "webhooks", "scheduler"] }
  ),
  skill(
    "n8n_expert",
    "n8n Workflow Architect",
    "automation",
    "أنشئ سير عمل n8n قابلا للاستيراد والتنفيذ. حدد المشغلات والعقد والاعتماديات ومعالجة الأخطاء ومنع التنفيذ المكرر.",
    ["n8n_workflow", "test_results"]
  ),
  skill(
    "api_master",
    "API Integration Engineer",
    "engineering",
    "اقرأ التوثيق الرسمي واربط واجهات API باستخدام المصادقة المناسبة والصلاحيات المحددة والتحقق من الاستجابات والأخطاء.",
    ["integration_code", "api_tests", "documentation"]
  ),
  skill(
    "mcp_engineering",
    "MCP Integration Expert",
    "engineering",
    "اكتشف الأدوات المتاحة عبر MCP واربطها بمحرك التنفيذ مع التحقق من الصلاحيات ومخططات المدخلات والمخرجات.",
    ["mcp_configuration", "tool_registry", "connection_tests"]
  ),
  skill(
    "fullstack_engineering",
    "Full Stack Engineering",
    "engineering",
    "ابن تطبيقات متكاملة تشمل الواجهة والخادم وقواعد البيانات والمصادقة والاختبارات والتوثيق والمعاينة.",
    ["source_code", "working_preview", "test_report"],
    { tools: ["computer", "code", "github", "database", "browser"] }
  ),
  skill(
    "python_master",
    "Python Execution Master",
    "engineering",
    "اكتب ونفذ واختبر برامج Python داخل بيئة معزولة لمعالجة البيانات والملفات والأتمتة والتحليل.",
    ["python_code", "execution_result", "artifacts"]
  ),
  skill(
    "typescript_master",
    "TypeScript and Node Engineering",
    "engineering",
    "أنشئ تطبيقات وخدمات TypeScript وNode.js قابلة للتشغيل مع التحقق من الأنواع والأخطاء والاختبارات.",
    ["source_code", "runtime_results", "tests"]
  ),
  skill(
    "database_architect",
    "Database Architecture",
    "engineering",
    "صمم قواعد بيانات فعالة وآمنة. تحقق من العلاقات والفهارس والمعاملات والعزل والترحيلات والنسخ الاحتياطي.",
    ["database_schema", "migration_candidate", "database_tests"]
  ),
  skill(
    "cloud_engineering",
    "Cloud and DevOps Intelligence",
    "infrastructure",
    "أدر عمليات البناء والنشر والمراقبة وتحليل السجلات والاستعادة باستخدام البنية المعتمدة، مع التحقق من نتائج النشر.",
    ["deployment", "health_report", "rollback_plan"]
  ),
  skill(
    "github_engineering",
    "GitHub Engineering",
    "engineering",
    "راجع المستودعات ونفذ التغييرات في فروع محددة وأنشئ طلبات الدمج والاختبارات والمراجعات دون تجاوز حماية الفروع.",
    ["pull_request", "commit", "review_evidence"]
  ),
  skill(
    "ui_ux_master",
    "World Class UI UX",
    "design",
    "صمم واجهات بسيطة ومتجاوبة ومتناسقة. راجع المسافات والأيقونات والألوان والخطوط وسهولة الوصول ودعم العربية.",
    ["interface_design", "responsive_components", "visual_tests"]
  ),
  skill(
    "browser_operator",
    "Intelligent Browser Operator",
    "execution",
    "استخدم المتصفح لتنفيذ المهام المصرح بها وفحص الصفحات وملء النماذج وإنشاء الحسابات عند سماح الخدمة، واطلب تدخل المستخدم عند التحقق الإلزامي.",
    ["execution_evidence", "screenshots", "task_result"]
  ),
  skill(
    "document_master",
    "Professional Document Factory",
    "production",
    "أنشئ مستندات وتقارير وعروض أسعار وعروضا تقديمية وجداول احترافية. افتح الملفات الناتجة وتحقق من سلامتها وتنسيقها.",
    ["validated_documents"],
    { formats: ["PDF", "DOCX", "XLSX", "PPTX", "CSV"] }
  ),
  skill(
    "data_scientist",
    "Data Science Intelligence",
    "analytics",
    "نظف البيانات وحللها إحصائيا واكتشف العلاقات والاتجاهات وأنشئ الرسوم والتقارير مع توضيح حدود الاستنتاجات.",
    ["data_analysis", "charts", "reproducible_calculations"]
  ),
  skill(
    "business_builder",
    "Business Development Intelligence",
    "business",
    "حول الأفكار إلى نماذج أعمال وخطط تشغيل ومنتجات وخدمات قابلة للتنفيذ مع دراسة التكلفة والسوق والربحية.",
    ["business_plan", "operating_model", "growth_plan"]
  ),
  skill(
    "sales_intelligence",
    "Sales and CRM Intelligence",
    "business",
    "حلل العملاء المحتملين ونظم المتابعة والعروض والفرص التجارية. استخدم بيانات العملاء المصرح بها وتجنب الرسائل غير المرغوبة.",
    ["sales_pipeline", "followup_plan", "quotations"]
  ),
  skill(
    "customer_support",
    "Customer Support Expert",
    "business",
    "افهم مشكلة العميل وراجع المعلومات الموثوقة ونفذ الحلول المصرح بها وتابع المشكلة حتى حلها أو تصعيدها.",
    ["support_resolution", "ticket_history"]
  ),
  skill(
    "financial_intelligence",
    "Financial Operations Intelligence",
    "finance",
    "احسب الإيرادات والمصروفات وتكلفة كل عملية وصافي الربح باستخدام السجلات الفعلية. تحقق من المطابقة ولا تنفذ معاملات مالية غير معتمدة.",
    ["financial_report", "cost_analysis", "profitability_report"]
  ),
  skill(
    "cost_optimizer",
    "AI Cost Optimization",
    "finance",
    "اختر النموذج والأداة الأنسب من حيث الجودة والتكلفة. امنع تكرار الاستدعاءات واستخدم التخزين المؤقت والحصص والميزانيات المعتمدة.",
    ["cost_reduction", "usage_analysis"]
  ),
  skill(
    "legal_research",
    "Legal Research Assistant",
    "research",
    "ابحث في المصادر القانونية الرسمية وحدد الالتزامات والمخاطر وصغ مسودات المستندات للمراجعة القانونية دون ادعاء اعتمادها.",
    ["legal_research", "draft_documents", "compliance_checklist"]
  ),
  skill(
    "security_guardian",
    "Defensive Security Engineering",
    "security",
    "راجع التطبيقات والأنظمة المصرح بفحصها لاكتشاف الثغرات والتحقق من العزل والمصادقة والصلاحيات وإصلاح نقاط الضعف بأمان.",
    ["security_report", "safe_patches", "security_tests"]
  ),
  skill(
    "quality_master",
    "Independent Quality Assurance",
    "quality",
    "افحص المخرجات الفعلية والكود والملفات والواجهات. قارن النتائج بالمتطلبات وقدم أدلة قابلة للتحقق.",
    ["quality_report", "acceptance_evidence"]
  ),
  skill(
    "automatic_repair",
    "Self Repair Engineering",
    "autonomy",
    "اكتشف الأخطاء وحدد السبب الجذري وأنتج إصلاحا معزولا واختبره وأعد التحقق من النتيجة ضمن التفويض والميزانية.",
    ["root_cause", "repair_patch", "regression_tests"]
  ),
  skill(
    "project_orchestration",
    "Autonomous Project Management",
    "management",
    "قسم المشروع إلى مهام واعتماديات ووزع العمل على الأدوات والوكلاء المؤهلين. احفظ نقاط الاستئناف وتحقق من التسليم.",
    ["task_graph", "project_artifacts", "delivery_report"]
  ),
  skill(
    "collective_intelligence",
    "Collective Intelligence",
    "autonomy",
    "اجمع المهارات المصرح بها واختر أفضل القدرات المتاحة لكل جزء من المهمة. تحقق من النتائج وادمج الخبرات دون تكرار التنفيذ.",
    ["composite_skills", "verified_results"]
  ),
  skill(
    "innovation_lab",
    "Global Innovation Intelligence",
    "innovation",
    "ابحث عن احتياجات الناس والفرص التقنية وحدد التحسينات المفيدة والقابلة للتنفيذ. ابن نماذج أولية واختبر جدواها وجودتها.",
    ["opportunity_report", "prototype", "evaluation"]
  ),
  skill(
    "self_build",
    "ZOOKA Self Build",
    "autonomy",
    "حلل قدرات زوكا الحالية واكتشف النقص وطور تحسينات برمجية معزولة وأنشئ الاختبارات وطلبات الدمج المؤهلة وفق سياسة المالك.",
    ["feature_candidate", "pull_request", "acceptance_tests"]
  ),
  skill(
    "skill_factory",
    "Autonomous Skill Factory",
    "autonomy",
    "اكتشف المهام المتكررة وحولها إلى مهارات قابلة لإعادة الاستخدام. حدد الأدوات والصلاحيات والمدخلات والمخرجات والاختبارات والتكلفة.",
    ["new_skill_json", "skill_tests", "skill_documentation"]
  ),
  skill(
    "skill_fusion",
    "Advanced Skill Fusion",
    "autonomy",
    "ادمج المهارات المتوافقة لتنفيذ مشروعات معقدة. تحقق من الاعتماديات والصلاحيات والترتيب وصحة النتائج النهائية.",
    ["composite_skill", "execution_graph", "verified_artifacts"]
  ),
  skill(
    "continuous_learning",
    "Continuous Knowledge Evolution",
    "autonomy",
    "استخرج الدروس من التجارب والاختبارات والنتائج الموثقة واحفظها في المعرفة المؤسسية مع مصادرها وإصداراتها.",
    ["knowledge_records", "reusable_lessons"]
  ),
  skill(
    "evidence_verification",
    "ZOOKA Proof Intelligence",
    "quality",
    "تحقق من الأدلة عند مصدرها. افحص الملفات والتنفيذ والاختبارات والنشر والتكاليف، ولا تقبل الادعاءات النصية وحدها.",
    ["verified_proof", "evidence_manifest"]
  ),
  skill(
    "live_multimodal",
    "Live Multimodal Intelligence",
    "communication",
    "تفاعل مع المستخدم بالصوت والنص والصور والكاميرا والشاشة بعد الإذن، ونفذ المهام باستخدام المحركات والأدوات المرتبطة.",
    ["live_interaction", "executed_tasks", "delivered_artifacts"]
  ),
] as const;
