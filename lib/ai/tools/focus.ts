/**
 * Tool focus for multi-connector agent requests.
 *
 * Production 2026-11-29 (chat ccbcd539-b188-4b57-b982-c956260fc612): with every tool family
 * exposed at once, a request naming three connectors (Vercel + GitHub + n8n) came back as a
 * literal fill-in-the-blank template with `0` tools executed, while the same model and the same
 * Agent mode ran a single-connector request correctly in 450 ms and 324 ms. A small model handed
 * roughly sixty tools and a three-part instruction answers from general knowledge instead of
 * planning.
 *
 * This narrows the tools exposed for that turn to the connector families the message actually
 * names. It narrows *connector* tools only: everything that is not a connector tool (documents,
 * web search, memory, images, the browser, task planning, workspace and platform inspection) is
 * always kept, because a request that names two connectors may also ask for a document, a search
 * or a screenshot. It never restricts a single-family or a general request: focus applies only
 * when two or more connector families are named, which is exactly the case that failed.
 * Everything else keeps the full toolset.
 */

interface Family {
  id: string;
  /** Matches the tool name for this family. */
  tool: RegExp;
  /** Matches the user's message in English or Arabic. */
  words: RegExp;
}

const FAMILIES: Family[] = [
  {
    id: "github",
    tool: /github/i,
    words:
      /github|git ?hub|جيت ?هاب|مستودع|مستودعات|ريبو|repositor|pull ?request|\bPR\b|طلب دمج/i,
  },
  { id: "vercel", tool: /vercel/i, words: /vercel|فيرسل|فيرسيل|نشر|deploy/i },
  { id: "n8n", tool: /n8n/i, words: /n8n|ان ?8 ?n|سير عمل|workflows?/i },
  {
    id: "supabase",
    tool: /supabase/i,
    words: /supabase|سوبابيس|قاعدة البيانات|database/i,
  },
  {
    id: "gmail",
    tool: /gmail/i,
    words:
      /gmail|جيميل|بريد|بريدي|ايميل|إيميل|ايميلات|mail|inbox|وارد|رسائل|رسائلي|رسالة|emails?/i,
  },
  { id: "drive", tool: /drive/i, words: /drive|درايف|جوجل درايف|ملفات|files/i },
  {
    id: "calendar",
    tool: /calendar/i,
    words: /calendar|تقويم|كالندر|موعد|مواعيد|events?/i,
  },
  {
    id: "stripe",
    tool: /stripe/i,
    words: /stripe|سترایب|سترايب|فواتير|invoice|subscription|اشتراك/i,
  },
  {
    id: "instagram",
    tool: /instagram/i,
    words: /instagram|انستجرام|إنستجرام|انستقرام/i,
  },
  { id: "facebook", tool: /facebook/i, words: /facebook|فيسبوك|فيس بوك|ميتا/i },
  { id: "linkedin", tool: /linkedin/i, words: /linkedin|لينكدان|لينكدإن/i },
  { id: "snapchat", tool: /snapchat/i, words: /snapchat|سناب/i },
  {
    id: "googleads",
    tool: /googleads/i,
    words: /google ads|جوجل ادز|جوجل إعلانات|ads account|حساب إعلاني/i,
  },
  {
    id: "telegram",
    tool: /telegram/i,
    words: /telegram|تلجرام|تليجرام|تلغرام/i,
  },
  {
    id: "x",
    tool: /^postToX$|^readXProfile$/i,
    words: /\btwitter\b|\bX\b|تويتر/i,
  },
  {
    id: "browser",
    tool: /^browser/i,
    words: /browser|متصفح|لقطة|screenshot|screenshots/i,
  },
];

/**
 * Tools that are not connector-specific but that a multi-connector request still needs: the plan
 * card, the two calls that prove or explain a connection, and the general work tools (a document,
 * a web lookup, a URL, a saved fact, a follow-up suggestion). They are cheap, they are what the
 * system prompt tells the model to reach for, and dropping them would trade one silent failure
 * for another.
 */
const ALWAYS_KEEP = new Set([
  // Code execution combines with any connector ("merge my Gmail and Drive data with Python").
  "runCode",
  "showTaskProgress",
  "query_supabase_records",
  "create_or_update_booking",
  "search_knowledge_base",
  "present_structured_summary",
  "testConnectorConnection",
  "listConnectorMatrix",
  "listIntegrationCatalog",
  "describeConnector",
  "readPlatformSections",
  "load_skill",
  "createDocument",
  "updateDocument",
  "readDocument",
  "searchWeb",
  "readUrl",
  "saveMemory",
  "requestSuggestions",
]);

/** True when this tool belongs to a connector family, so it may be narrowed away. */
function isConnectorTool(name: string): boolean {
  return FAMILIES.some((family) => family.tool.test(name));
}

export function detectFamilies(text: string): string[] {
  const ids: string[] = [];
  for (const family of FAMILIES) {
    if (family.words.test(text)) {
      ids.push(family.id);
    }
  }
  return ids;
}

/**
 * Returns the tool names to expose for this turn, or null to keep every tool.
 *
 * Null means "do not restrict": no family detected, or only one. A multi-connector request is the
 * only case where a narrowed set measurably helps, and restricting anything else would hide a
 * tool the user did not name.
 *
 * Only connector tools are ever removed. A request that names Gmail and Drive and also asks for a
 * document keeps createDocument; one that names Vercel and GitHub and also asks to look something
 * up keeps webSearch. Removing those would trade one silent failure for another.
 */
export function focusToolNames(
  text: string,
  allNames: readonly string[]
): string[] | null {
  if (!text.trim()) {
    return null;
  }
  const families = detectFamilies(text);
  if (families.length < 2) {
    return null;
  }

  const wanted = FAMILIES.filter((family) => families.includes(family.id));
  // A family the message names may have no tools in this deployment (not connected, not built).
  // Narrowing would then hide every tool that could still answer the rest of the request, so
  // keep the full set and let the model say which part is unavailable.
  if (
    wanted.some((family) => !allNames.some((name) => family.tool.test(name)))
  ) {
    return null;
  }

  const focused = allNames.filter(
    (name) =>
      ALWAYS_KEEP.has(name) || wanted.some((family) => family.tool.test(name))
  );
  // If nothing from the named families survived, narrowing hides more than it focuses.
  return focused.some((name) => isConnectorTool(name)) ? focused : null;
}
