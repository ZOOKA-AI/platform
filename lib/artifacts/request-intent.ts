/** Admission rule, not a claim that natural-language intent can always be inferred. */
function normalize(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u0640\u064b-\u065f\u0670]/gu, "")
    .replace(/[أإآ]/gu, "ا")
    .replaceAll("’", "'");
}

// A ban on replacements narrows an independent creation request. Mask the
// entire phrase so its noun cannot complete an unrelated "write here" command.
const replacementAr =
  /(?:^|[^\p{L}\p{N}_])و?(?:لا\s+(?:تنشئ|تنشي|تكتب|تعمل|تفتح|تقم\s+بانشاء)|ب?دون\s+(?:انشاء|كتابة|عمل|فتح))\s+(?:(?:اي\s+)?(?:مستندا?|ملفا?|تقريرا?|وثيقة|نسخة)\s+)?(?:بديلا?|بديلة|اخر[ىا]?|ثانيا?|ثانية|اضافيا?|اضافية)(?!\p{L})/gu;
const replacementEn =
  /\b(?:(?:do not|don't|never)\s+(?:create|write|open|make|generate|prepare|draft)|without\s+(?:creating|writing|opening|making|generating|preparing|drafting))\s+(?:(?:a|an|any)\s+)?(?:second|additional|another|alternative|alternate|replacement|backup|duplicate)(?:\s+(?:document|file|copy|report|draft|spreadsheet)\b|(?=[.!?]|$))/gu;

const creationBanAr =
  /(?:^|[^\p{L}\p{N}_])و?(?:لا\s+(?:تنشئ|تنشي|تفتح|تقم\s+بانشاء|اريد\s+انشاء|(?:تكتب|تعمل)\s+(?:اي\s+)?(?:مستند|تقرير|ملف|وثيقة))|(?:ب?دون|بلا|لا)\s+(?:انشاء|كتابة|فتح|مستند|تقرير))/u;
const creationBanEn =
  /\b(?:(?:do not|don't|never)\s+(?:create|open|write|draft|make|generate|prepare)|without\s+(?:creat(?:e|ing)|writ(?:e|ing)|open(?:ing)?|making|generating|preparing|drafting))\b[^.,!?;\n]{0,40}\b(?:document|report|editor|file|draft|article|essay|letter|spreadsheet)s?\b|\b(?:do not|don't|never)\s+(?:create|write)\s*[.!?]*$/u;
const editBan =
  /(?:^|[^\p{L}\p{N}_])و?(?:لا\s+(?:تعدل|تغير|تحدث|تحرر|تضف|تضيف)|(?:ب?دون|بلا)\s+(?:تعديل|تغيير|تحديث|تحرير))|\b(?:(?:do not|don't|never)\s+(?:edit|change|modify|update)|without\s+(?:editing|changing|modifying|updating))\b/u;
const readOnly =
  /(?:للقراءة|قراءة|اقرا(?:ها?)?)\s+فقط|\bread(?: it)?[ -]only\b|\bno writes?\b/u;
const documentNoun =
  /(?:^|[^\p{L}\p{N}_])(?:ال|لل)?(?:مستند|وثيقة|تقرير|مسودة|مقال|خطاب|رسالة|جدول|تقارير|جداول|وثائق|مسودات)(?:ا|ات|ي|ك|ه|ها|ين|ان)?(?!\p{L})|\b(?:document|report|draft|article|essay|letter|spreadsheet)s?\b/u;
const create =
  /(?:^|[\s،,؛;.!?؟:])و?(?:اكتب|انشئ|انشي|قم\s+بانشاء|اعمل|جهز|صمم|write|create|draft|prepare|make|generate)\s+([^،,؛;.!?؟\n]{1,52})/gu;
const edit =
  /(?:^|[\s،,؛;.!?؟:])و?(?:حرر|عدل|حدث|اضف\s+(?:فقرة|سطرا?|نصا?|كلمة|جملة)\s+(?:الى|في)|قم\s+بتعديل|edit|update|modify)\s+([^،,؛;.!?؟\n]{1,52})/gu;
const editReference =
  /(?:^|[\s،,؛;.!?؟:])و?(?:عدل|حدث|حرر|قم\s+بتعديل|اضف\s+الي)ها?(?!\p{L})|\b(?:edit|update|modify|append to) it\b/u;
const one =
  /(?:مستندا?|وثيقة|تقريرا?|جدولا?|مقالا?|خطابا?|رسالة)\s+(?:(?:خاصا?|خاصة|جديدا?|جديدة|نصيا?|نصية|زوكا|zooka)\s+){0,2}(?:واحدا?|واحدة|١|1)(?![\p{L}\p{N}])|\b(?:one|single|1)\s+(?:(?:private|new|text|local|zooka|زوكا)\s+){0,2}(?:document|report|draft|article|essay|letter|spreadsheet)\b/u;
// Privacy and cardinality are independent. Two private drafts must stay local
// but cannot share the same creation cache or the same document id.
const privateScope =
  /(?:مستند|وثيقة|تقرير|مسودة|مقال|خطاب|رسالة|جدول|تقارير|جداول|وثائق|مسودات)(?:ا|ات|ين|ان)?\s+(?:(?:واحدا?|واحدة|جديدا?|جديدة|زوكا|zooka)\s+){0,2}(?:ال)?(?:خاص|محلي)(?:ا|ة|ين|ان)?(?!\p{L})|(?:داخل|في)\s+(?:مساحة\s+)?زوكا\s+فقط|\b(?:private|local)\s+(?:(?:single|one|text|new|zooka|زوكا)\s+){0,2}(?:document|report|draft|article|essay|letter|spreadsheet)s?\b|\b(?:in|inside) zooka only\b/u;
const multiple =
  /(?:مستند|تقرير|مقال|خطاب|جدول)(?:ين|ان|ات)(?!\p{L})|تقارير|جداول|وثائق|مسودات|\b(?:documents|reports|drafts|articles|essays|letters|spreadsheets)\b|(?:\sو(?:(?:انشئ|اكتب|اعمل)\s+)?(?:مستند|وثيقة|تقرير|مسودة|مقال|خطاب|رسالة|جدول)|\band\s+(?:(?:create|write|make|generate)\s+)?(?:(?:a|another|one|private|local|new)\s+){0,3}(?:document|report|draft|article|essay|letter|spreadsheet)\b)/u;
const operation =
  /اصلاح|اصلح|صلح|افحص|فحص|تدقيق|انشر|نشر|repair|fix\b|audit|deploy|rollback|restore/u;

function* requestedObjects(text: string, verbs: RegExp) {
  for (const [, object] of text.matchAll(verbs)) {
    if (documentNoun.test(object)) {
      yield object;
    }
  }
}

function documentIntent(text: string) {
  const request = normalize(text);
  // Quoted examples, code, UI labels and how-to questions aren't commands.
  const unquoted = request.replace(
    /\x60{3}[\s\S]*?\x60{3}|"[^"\n]*"|«[^»\n]*»|“[^”\n]*”|\x60[^\x60\n]*\x60/gu,
    "."
  );
  const primary = unquoted
    .replace(replacementAr, ".")
    .replace(replacementEn, ".");
  const noReplacement = primary !== unquoted;
  const denied = creationBanAr.test(primary) || creationBanEn.test(primary);
  const noEdit = editBan.test(unquoted);
  const noWrite = readOnly.test(unquoted);
  const instructions = primary.replace(
    /(?:كيف\s+(?:يمكنني\s+(?:ان\s+)?)?|(?:زر|عبارة|مثال|دالة|اداة|امر)\s+)(?:انشئ|تنشئ|اكتب|عدل|حدث|اضف)|\bhow\s+(?:(?:can|do) i |to |(?:can |do )?you )?(?:create|write|edit|update|make|generate)\b|\b(?:tool|function|command|button|action) (?:create|edit|update|make|generate)\b|\b(?:create|edit|update|make|generate) document (?:button|action|tool)\b/gu,
    "."
  );
  const operational = operation.test(request);
  // "Update it" in an audit can refer to the deployment, not a document.
  const referenced =
    editReference.test(instructions) &&
    (!operational || documentNoun.test(instructions));
  const [creation, secondCreation] =
    noWrite || denied ? [] : requestedObjects(instructions, create);
  const [editTarget] = requestedObjects(instructions, edit);
  const editing = !noWrite && !noEdit && (referenced || Boolean(editTarget));
  const requested = Boolean(creation || editing);
  const local =
    requested &&
    (privateScope.test(instructions) ||
      /(?:داخل|في) محرر مستندات زوكا فقط/u.test(instructions));
  const single = Boolean(
    creation &&
      (noReplacement || local || one.test(creation)) &&
      !multiple.test(creation.replace(/محرر مستندات زوكا/gu, "")) &&
      !secondCreation
  );
  // Other artifact requests (e.g. code) retain their normal admission path.
  const guarded =
    noWrite ||
    denied ||
    noEdit ||
    noReplacement ||
    operational ||
    documentNoun.test(request);
  return {
    requested,
    single,
    local,
    blockCreation: !creation && (guarded || editing),
    blockUpdate: !editing && guarded,
  };
}

export function documentRequested(text: string): boolean {
  return documentIntent(text).requested;
}

export function privateDocumentRequested(text: string): boolean {
  return documentIntent(text).local;
}

export function singleDocumentRequested(text: string): boolean {
  return documentIntent(text).single;
}

export function documentCreationBlocked(text: string): boolean {
  return documentIntent(text).blockCreation;
}

export function documentUpdateBlocked(text: string): boolean {
  return documentIntent(text).blockUpdate;
}

export function operationalRequestWithoutDocument(text: string): boolean {
  return operation.test(normalize(text)) && !documentRequested(text);
}
