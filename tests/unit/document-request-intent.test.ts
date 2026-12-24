import { describe, expect, it } from "vitest";
import {
  documentDecision,
  requiresEditApproval,
} from "@/lib/artifacts/edit-approval";
import {
  documentCreationBlocked,
  documentRequested,
  documentUpdateBlocked,
  operationalRequestWithoutDocument,
  privateDocumentRequested,
  singleDocumentRequested,
} from "@/lib/artifacts/request-intent";

it.each([
  "أنشئ مستنداً خاصاً واحداً ثم عدله فقط بعد أن أقول نعم",
  "عدّل المستند بس لما أقول لك موافق",
  "عدله لو قلت لك نعم",
  "Create one private document. Edit it only after I say yes.",
  "Update the document if I reply “yes”.",
  "Edit it once I give the go-ahead.",
  "أنشئ مستندًا واحدًا ثم عدّله فقط لو وافقت",
  "عدّل المستند إذا وافقت.",
  "عدّل المستند إِذا وَافَقْتُ عليه",
  "عدّل المستند بعد موافقتي",
])("requires a separate edit decision for %s", (text) => {
  expect(requiresEditApproval(text)).toBe(true);
});

it.each([
  "عدّل المستند",
  "اكتب في المستند إذا انتهى العمل",
  "عدّله لو اكتمل",
  "Edit the document and write yes",
  "عدّل المستند واكتب نعم",
])("does not match a partial approval phrase in %s", (text) => {
  expect(requiresEditApproval(text)).toBe(false);
});

describe("admission for a single document", () => {
  it.each([
    "أنشئ مستندًا خاصًا واحدًا ثم عدّله واقرأه. لا تنشئ مستندًا بديلًا",
    "افحص الوكيل. أنشئ مستنداً خاصاً واحداً، ثم عدّله واقرأه، ولا تُنشِئ مُسْتَنَدًا بديلاً. لا تستخدم Google Drive",
    "افحص زوكا ثم انشئ مستند خاص ولا تنشئ مستند آخر",
    "اعمل مستند بدون إنشاء مستند إضافي",
    "أنشئ مستنداً خاصاً واحداً",
    "اكتب وثيقة واحدة فقط",
    "قم بإنشاء مستند خاص واحد وقم بتعديله ثم أعد قراءته؛ لا تنشئ مستندًا بديلًا",
    "افحص المستودع.أنشئ مستندا واحدا.ثم عدله",
    "أنشئ مستندًا خاصًا دون إنشاء مستندٍ بديلٍ",
    "أنشئ مستندًا واحدًا ولا تكتب في Google Drive",
    "لا تنشئ مستندًا بديلًا. من فضلك أنشئ مستندًا واحدًا",
    "Audit the agent and create a private document, then edit it. Do not create a replacement document.",
    "Create a document. Don’t create another document or use Google Drive.",
    "Create exactly one private document, update it, then read it.",
    "Create a private document, don't create another.",
  ])("permits only the primary creation for %s", (text) => {
    expect(documentRequested(text)).toBe(true);
    expect(singleDocumentRequested(text)).toBe(true);
    expect(documentCreationBlocked(text)).toBe(false);
    expect(operationalRequestWithoutDocument(text)).toBe(false);
  });

  it.each([
    "لا تنشئ مستندًا",
    "لا تُنشِئ مستندًا بديلًا",
    "راجع المستودع بدون إنشاء مستند",
    "اكتب هنا، ولا تنشئ مستندًا آخر",
    "أنشئ مستندًا واحدًا. لا تنشئ أي مستند.",
    "اكتب تقريراً عن الإصلاح لكن لا تنشئ مستنداً جديداً",
    "Do not create a document",
    "Do not prepare a report",
    "Audit the create document tool",
    "Do not create another document.",
    "Create a single document, but do not create any document.",
    "Audit the app without creating a report.",
    "Audit the “create document” action",
    "افحص زر «أنشئ مستندًا»",
    "افحص الدالة createDocument ولا تنشئ مستندًا بديلًا",
    "Fix the Create Document button",
    "How do I create a document?",
    "كيف أنشئ مستندًا؟",
    "اشرح عبارة «أنشئ مستندًا»",
    "افحص زر أنشئ مستندًا",
    "افحص التطبيق ولا تعدّل المستند",
    "Audit the app and do not edit the document.",
    "افحص المستودع ثم عدله وانشره",
    "Audit the repository and update it",
    "أصلح خطأ الجدولة ثم حدث الجدولة",
    "افحص النص التالي\n```\nأنشئ مستندا واحدا\n```",
  ])("does not infer consent from a prohibition or mention in %s", (text) => {
    expect(documentRequested(text)).toBe(false);
    expect(singleDocumentRequested(text)).toBe(false);
    expect(documentCreationBlocked(text)).toBe(true);
  });

  it.each([
    "عدّل المستند الموجود ولا تنشئ مستندا بديلا",
    "Update the existing document. Do not create a second document.",
    "Edit the report without creating a document.",
  ])("permits an edit without authorizing creation for %s", (text) => {
    expect(documentRequested(text)).toBe(true);
    expect(documentUpdateBlocked(text)).toBe(false);
    expect(singleDocumentRequested(text)).toBe(false);
    expect(documentCreationBlocked(text)).toBe(true);
  });

  it.each(["اكتب تقريرا عن يوم واحد", "Create a report on one incident"])(
    "does not mistake an unrelated count for a creation limit in %s",
    (text) => {
      expect(documentRequested(text)).toBe(true);
      expect(singleDocumentRequested(text)).toBe(false);
      expect(documentCreationBlocked(text)).toBe(false);
    }
  );
});

it.each(["Write a code file", "اكتب لي ملف برمجي"])(
  "preserves the normal artifact path for %s",
  (text) => {
    expect(documentCreationBlocked(text)).toBe(false);
    expect(singleDocumentRequested(text)).toBe(false);
  }
);

describe("document update admission", () => {
  it.each([
    "أنشئ مستندًا خاصًا واحدًا ثم عدّله واقرأه. لا تنشئ مستندًا بديلًا",
    "افحص ثم أنشئ مستندًا وعدله واقرأه",
    "أنشئ مستندا واحدا ثم أضف إليه سطرا ثم اقرأه",
    "قم بإنشاء مستند خاص واحد وقم بتعديله ثم أعد قراءته؛ لا تنشئ مستندًا بديلًا",
    "Create a document then update it. Do not create another document.",
    "Edit it, without creating a replacement document.",
  ])("allows requested changes to the same document for %s", (text) => {
    expect(documentUpdateBlocked(text)).toBe(false);
  });

  it.each([
    "لا تعدّل المستند",
    "اقرأ المستند ولا تعدّله",
    "افحص المستند للقراءة فقط",
    "اقرأ المستند فقط",
    "اقرأه فقط",
    "Read it only",
    "Read only. Do not edit.",
    "Read the document without modifying it",
    "Read the existing document",
    "This document is read-only",
    "Audit the platform and deploy",
  ])("blocks both kinds of write for %s", (text) => {
    expect(documentCreationBlocked(text)).toBe(true);
    expect(documentUpdateBlocked(text)).toBe(true);
  });

  it.each([
    "أنشئ مستندًا واحدًا ولا تعدّله",
    "Create a document. Do not update it.",
  ])("keeps an explicit edit ban separate from creation in %s", (text) => {
    expect(documentCreationBlocked(text)).toBe(false);
    expect(documentUpdateBlocked(text)).toBe(true);
  });
});

describe("document privacy and count", () => {
  it.each([
    "Create a private document. Then update it and read it.",
    "أنشئ مستندًا خاصًا ثم عدله واقرأه",
    "Write a private report in Zooka only.",
  ])("protects an implicitly singular private draft for %s", (text) => {
    expect(singleDocumentRequested(text)).toBe(true);
    expect(privateDocumentRequested(text)).toBe(true);
    expect(documentCreationBlocked(text)).toBe(false);
    expect(documentUpdateBlocked(text)).toBe(text.startsWith("Write"));
  });

  it.each([
    "Create two private documents",
    "Create a private document and a report",
    "Create a private document and create a private report",
    "Create a private document. Write a private report.",
    "أنشئ مستندين خاصين",
    "أنشئ مستندًا خاصًا وتقريرًا خاصًا",
  ])("does not coalesce multiple private drafts in %s", (text) => {
    expect(documentCreationBlocked(text)).toBe(false);
    expect(singleDocumentRequested(text)).toBe(false);
    expect(privateDocumentRequested(text)).toBe(true);
  });

  it.each(["Generate a report", "Make a spreadsheet"])("accepts %s", (text) => {
    expect(documentRequested(text)).toBe(true);
    expect(documentCreationBlocked(text)).toBe(false);
    expect(documentUpdateBlocked(text)).toBe(true);
  });

  it.each(["أضف فقرة إلى المستند", "عدّل المستند الخاص"])(
    "edits only for %s",
    (text) => {
      expect(documentRequested(text)).toBe(true);
      expect(documentCreationBlocked(text)).toBe(true);
      expect(documentUpdateBlocked(text)).toBe(false);
    }
  );

  it.each([
    "Do not create any draft",
    "Do not generate a report",
    "How do I make a spreadsheet?",
    "لا تضف فقرة إلى المستند",
  ])("does not infer writes from %s", (text) => {
    expect(documentRequested(text)).toBe(false);
    expect(documentCreationBlocked(text)).toBe(true);
    expect(documentUpdateBlocked(text)).toBe(true);
  });
});

it("keeps edits of an existing private document inside Zooka", () => {
  const text = "عدّل المستند الخاص ثم اقرأه، ولا تنشئ مستندًا بديلًا.";
  expect(privateDocumentRequested(text)).toBe(true);
  expect(documentUpdateBlocked(text)).toBe(false);
  expect(documentCreationBlocked(text)).toBe(true);
});

it.each([
  "Create a private Zooka document and then edit it after my approval.",
  "Read two sources, then write one private ZOOKA document and update it.",
  "أنشئ مستند زوكا خاصًا واحدًا ثم عدّله بعد موافقتي.",
  "أنشئ مستند Zooka خاصًا واحدًا ثم عدله.",
])("preserves private scope with the product name: %s", (text) => {
  expect(privateDocumentRequested(text)).toBe(true);
  expect(singleDocumentRequested(text)).toBe(true);
  expect(documentCreationBlocked(text)).toBe(false);
  expect(documentUpdateBlocked(text)).toBe(false);
});

it.each([
  "بعد ما أوافق",
  "لمّا أوافق",
  "عندما أوافق عليه",
  "بعد موافقتي",
  "بإذني",
])("requires an approval card before the requested edit %s", (condition) => {
  const text = `اقرأ ملف vercel.json وافحص طلب الدمج #587 من GitHub ZOOKA-AI/platform ثم أنشئ مستندًا خاصًا واحدًا ثم عدله ${condition} واقرأه. لا تستخدم Google Drive.`;
  expect(singleDocumentRequested(text)).toBe(true);
  expect(documentUpdateBlocked(text)).toBe(false);
  expect(requiresEditApproval(text)).toBe(true);
});

it("does not impose an approval on an unconditional edit", () => {
  expect(requiresEditApproval("أنشئ مستندًا خاصًا ثم عدله واقرأه.")).toBe(false);
});

it.each([
  "approval-requested",
  "output-error",
  "output-available",
  "output-denied",
])("rejects a sibling edit even after reloading a %s decision", (state) => {
  const id = "33333333-3333-4333-8333-333333333333";
  const created = {
    type: "tool-createDocument",
    state: "output-available",
    output: { id, persisted: true },
  };
  const first = {
    type: "tool-updateDocument",
    state,
    toolCallId: "edit-1",
    approval: { id: "card-1" },
    input: { id, description: "First edit" },
  };
  const second = {
    ...first,
    state: "approval-requested",
    toolCallId: "edit-2",
    approval: { id: "card-2" },
    input: { id, description: "Second edit" },
  };
  const answered = {
    ...second,
    state: "approval-responded",
    approval: { id: "card-2", approved: true },
  };
  const decide = (earlier: unknown[]) => {
    const row = {
      id: "assistant",
      role: "assistant",
      parts: [created, ...earlier, second],
    };
    return documentDecision(
      [{ ...row, parts: [created, ...earlier, answered] }],
      [row],
      "أنشئ مستندًا خاصًا واحدًا ثم عدله بعد موافقتي واقرأه"
    );
  };
  expect(decide([])).toMatchObject({ approved: true, toolCallId: "edit-2" });
  expect(decide([first])).toBeUndefined();
});
