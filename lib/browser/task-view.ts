const actions: Record<string, [string, string]> = {
  browserNavigate: ["فتح الصفحة", "Open page"],
  browserRead: ["قراءة الصفحة", "Read page"],
  browserScreenshot: ["التقاط صورة", "Capture screenshot"],
  browserClick: ["النقر على عنصر", "Click element"],
  browserType: ["الكتابة في حقل", "Fill field"],
  browserScroll: ["تمرير الصفحة", "Scroll page"],
  browserStatus: ["حالة المتصفح", "Browser status"],
};

export function browserAction(type: string, lang: "ar" | "en") {
  const key = type.slice("tool-".length);
  return type.startsWith("tool-") && Object.hasOwn(actions, key)
    ? actions[key][lang === "ar" ? 0 : 1]
    : null;
}

// A tool result identifies the session to request. It never grants access.
// The server rechecks workspace, actor and live status before each frame.
export function lastBrowserTask(
  messages: readonly {
    id: string;
    role: string;
    parts: readonly { type: string; state?: string; output?: unknown }[];
  }[]
) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role !== "assistant") {
      continue;
    }
    for (let j = message.parts.length - 1; j >= 0; j--) {
      const part = message.parts[j];
      if (
        !browserAction(part.type, "en") ||
        part.state !== "output-available"
      ) {
        continue;
      }
      const result = part.output as
        | { sessionId?: unknown; ok?: unknown; open?: unknown }
        | undefined;
      if (
        result?.ok !== true ||
        result.open === false ||
        typeof result.sessionId !== "string" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(result.sessionId)
      ) {
        continue;
      }
      return { messageId: message.id, sessionId: result.sessionId };
    }
  }
  return null;
}
