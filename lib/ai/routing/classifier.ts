/**
 * Deterministic task classifier: keyword and shape rules in Arabic and English, no model call,
 * so routing adds no latency or cost. It decides the task type, a complexity level and what the
 * chosen model must support (tools, vision).
 */
export const TASK_TYPES = [
  "CHAT",
  "REASONING",
  "CODING",
  "DEBUGGING",
  "RESEARCH",
  "DATA_ANALYSIS",
  "DOCUMENTS",
  "VISION",
  "IMAGE_GENERATION",
  "VIDEO_GENERATION",
  "AUTOMATION",
  "AGENT_EXECUTION",
] as const;
export type TaskType = (typeof TASK_TYPES)[number];
export type Complexity = "low" | "medium" | "high";

export interface TaskClassification {
  type: TaskType;
  complexity: Complexity;
  needsTools: boolean;
  needsVision: boolean;
  signals: string[];
}

const RULES: [TaskType, RegExp][] = [
  [
    "DEBUGGING",
    /(stack ?trace|traceback|exception|TypeError|ReferenceError|segfault|\bbug\b|\berror\b.*\b(line|code)\b|خطأ برمجي|أصلح (الخطأ|الكود|البق)|ما يشتغل الكود|debug)/i,
  ],
  [
    "CODING",
    /(```|\bfunction\b|\bclass\b|typescript|javascript|python|\bsql\b|regex|react|next\.js|api endpoint|اكتب (كود|دالة|برنامج|سكربت)|برمج|كود)/i,
  ],
  [
    "IMAGE_GENERATION",
    /(generate (an )?image|draw|logo design|صمم (صورة|شعار)|ارسم|ولّد صورة|أنشئ صورة)/i,
  ],
  [
    "VIDEO_GENERATION",
    /(generate (a )?video|make a video|فيديو (قصير|ترويجي)|أنشئ فيديو|ولّد فيديو)/i,
  ],
  [
    "AUTOMATION",
    /(n8n|workflow|zapier|automate|schedule (a|the) task|أتمتة|سير عمل|مهمة مجدولة)/i,
  ],
  [
    "AGENT_EXECUTION",
    /(create (a |the )?project|open (the )?projects|list (my )?(projects|agents|tasks)|github|gmail|google drive|connector|أنشئ مشروع|افتح (قائمة )?المشاريع|اعرض (المشاريع|الوكلاء|المهام)|الموصل|التكامل)/i,
  ],
  [
    "DATA_ANALYSIS",
    /(csv|excel|spreadsheet|dataset|chart|pivot|average|median|regression|حلل (البيانات|الأرقام)|جدول بيانات|إحصاء)/i,
  ],
  [
    "DOCUMENTS",
    /(summari[sz]e (this|the) (document|pdf|file)|contract|proposal|report|لخص (المستند|الملف|العقد)|اكتب (تقرير|عرض|عقد|مقال))/i,
  ],
  [
    "RESEARCH",
    /(latest|news|search (the web|online)|compare .* (prices|options)|ابحث|آخر الأخبار|أحدث|مصادر)/i,
  ],
  [
    "REASONING",
    /(prove|step by step|logic puzzle|riddle|optimi[sz]e|probability|برهن|خطوة بخطوة|لغز|مسألة|احسب)/i,
  ],
];

export function classifyTask(input: {
  text: string;
  hasImage?: boolean;
  agentMode?: boolean;
}): TaskClassification {
  const text = input.text ?? "";
  const signals: string[] = [];
  let type: TaskType = "CHAT";
  for (const [candidate, pattern] of RULES) {
    if (pattern.test(text)) {
      type = candidate;
      signals.push(`keyword:${candidate}`);
      break;
    }
  }
  if (input.hasImage && (type === "CHAT" || type === "DOCUMENTS")) {
    type = "VISION";
    signals.push("attachment:image");
  }
  if (input.agentMode && type === "CHAT") {
    type = "AGENT_EXECUTION";
    signals.push("agent_mode");
  }

  const length = text.length;
  const lines = text.split("\n").length;
  let complexity: Complexity = "low";
  if (
    length > 1500 ||
    lines > 30 ||
    /(architecture|design a system|refactor|معمارية|خطة كاملة|متعدد الخطوات)/i.test(
      text
    )
  ) {
    complexity = "high";
  } else if (
    length > 300 ||
    type === "CODING" ||
    type === "DEBUGGING" ||
    type === "REASONING" ||
    type === "DATA_ANALYSIS"
  ) {
    complexity = "medium";
  }
  signals.push(`length:${length}`);

  return {
    type,
    complexity,
    needsTools:
      Boolean(input.agentMode) ||
      type === "AGENT_EXECUTION" ||
      type === "RESEARCH" ||
      type === "AUTOMATION",
    needsVision: Boolean(input.hasImage),
    signals,
  };
}
