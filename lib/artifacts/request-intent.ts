/** Admission rule, not a claim that natural-language intent can always be inferred. */
export function documentRequested(text: string): boolean {
  const request = text.normalize("NFKC").toLowerCase();
  if (
    /(?:لا|بدون)\s+(?:تنشئ|تفتح|إنشاء|انشاء|مستند|تقرير)|(?:do not|don't|without)\s+(?:create|open|write).{0,30}(?:document|report|editor)/i.test(
      request
    )
  ) {
    return false;
  }
  return /(?:اكتب|أنشئ|انشئ|اعمل|جهز|صمم|حرر|عد[ّل]+).{0,45}(?:مستند|وثيقة|تقرير|مقال|خطاب|رسالة|جدول)|(?:write|create|draft|edit|update|prepare).{0,45}(?:document|report|article|essay|letter|spreadsheet)/i.test(
    request
  );
}

export function operationalRequestWithoutDocument(text: string): boolean {
  return (
    /إصلاح|اصلاح|اصلح|أصلح|صلح|افحص|فحص|تدقيق|انشر|نشر|repair|fix\b|audit|deploy|rollback|restore/i.test(
      text
    ) && !documentRequested(text)
  );
}
