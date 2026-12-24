import { describe, expect, it } from "vitest";
import { createDocumentOutcome } from "@/lib/ai/stream/document-outcome";
import { documentReceiptFilter } from "@/lib/ai/stream/document-receipt";

const base = {
  lang: "en" as const,
  editRequested: false,
  readRequested: false,
};
const id = "internal-test-document-id";
const create = {
  type: "tool-input-available" as const,
  toolName: "createDocument",
  toolCallId: "create",
  input: { title: "Private title" },
};
const edit = {
  type: "tool-input-available" as const,
  toolName: "updateDocument",
  toolCallId: "edit",
  input: { id, description: "Private edit" },
};
const read = {
  type: "tool-input-available" as const,
  toolName: "readDocument",
  toolCallId: "read",
  input: { id },
};
const created = {
  type: "tool-output-available" as const,
  toolCallId: "create",
  output: { id, persisted: true },
};
const edited = { ...created, toolCallId: "edit" };
const content = {
  type: "tool-output-available" as const,
  toolCallId: "read",
  output: { id, content: "Private body", truncated: false },
};
const pending = {
  type: "tool-approval-request" as const,
  approvalId: "approval",
  toolCallId: "edit",
};
const decision = { approved: true, toolCallId: "edit", documentId: id };

describe("source-bound document replies", () => {
  it.each(["Done", "تم التنفيذ", "لا أملك صلاحية الكتابة"])(
    "drops an untrusted reply (%s) without suppressing non-text events",
    (raw) => {
      const guard = createDocumentOutcome(base);
      const start = { type: "start-step" as const };
      expect(guard.filter(start)).toBe(start);
      expect(guard.filter({ type: "text-start", id: "a" })).toBeUndefined();
      expect(
        guard.filter({ type: "text-delta", id: "a", delta: raw })
      ).toBeUndefined();
      expect(guard.filter({ type: "text-end", id: "a" })).toBeUndefined();
      expect(guard.isComplete()).toBe(false);
      const receipt = guard.finish();
      expect(receipt.map((chunk) => chunk.type)).toEqual([
        "text-start",
        "text-delta",
        "text-end",
      ]);
      expect(receipt[1]).toMatchObject({ delta: guard.text() });
      expect(guard.text()).toContain("could not verify");
      expect(JSON.stringify(receipt)).not.toContain(raw);
      expect(guard.finish()).toEqual([]);
    }
  );
  it.each([
    {},
    { persisted: true },
    { id, persisted: "true" },
    { id, persisted: false },
    { id, persisted: true, error: "failed" },
    { id, persisted: true, state: "BLOCKED" },
  ])("does not count a missing or failed write %j", (output) => {
    const guard = createDocumentOutcome(base);
    guard.filter(create);
    guard.filter({ ...created, output });
    expect(guard.isComplete()).toBe(false);
    expect(guard.text()).not.toContain(id);
  });
  it("ignores unpaired, source and preliminary results", () => {
    const guard = createDocumentOutcome(base);
    guard.filter(edited);
    guard.filter({
      ...create,
      toolName: "readGitHubFile",
      toolCallId: "source",
    });
    guard.filter({ ...created, toolCallId: "source" });
    guard.filter(create);
    guard.filter({ ...created, preliminary: true });
    expect(guard.isComplete()).toBe(false);
    guard.filter(created);
    expect(guard.isComplete()).toBe(true);
    expect(guard.text()).toContain("saved in Zooka");
  });
  it("requires a matched tool id and local execution", () => {
    const guard = createDocumentOutcome(base);
    guard.filter(create);
    guard.filter({ ...created, toolCallId: "somewhere-else" });
    expect(guard.isComplete()).toBe(false);
    guard.filter({ ...created, providerExecuted: true });
    expect(guard.isComplete()).toBe(false);
  });
  it("reports only a verified draft during approval, never a completed edit", () => {
    const guard = createDocumentOutcome({
      ...base,
      lang: "ar",
      editRequested: true,
    });
    for (const chunk of [create, created, edit, pending]) {
      expect(guard.filter(chunk)).toBe(chunk);
    }
    expect(guard.isComplete()).toBe(false);
    expect(guard.text()).toContain("المسودة");
    expect(guard.text()).toContain("بانتظار موافقتك");
    expect(guard.text()).not.toContain("حُفظ التعديل");
    expect(guard.finish()).toEqual([]);
    expect(JSON.stringify(guard.finish())).not.toContain(id);
  });
  it("does not infer a saved draft from a pending or denied edit", () => {
    const guard = createDocumentOutcome({ ...base, editRequested: true });
    guard.filter(edit);
    guard.filter(pending);
    expect(guard.text()).toBe("Approval is pending.");
    guard.filter({ type: "tool-output-denied", toolCallId: "edit" });
    expect(guard.isComplete()).toBe(false);
    expect(guard.text()).toBe("The edit was not approved.");
  });
  it("waits for output on an approved continuation and rejects another target", () => {
    for (const output of [
      undefined,
      { ...edited, toolCallId: "other" },
      { ...edited, output: { id: "other", persisted: true } },
    ]) {
      const guard = createDocumentOutcome({
        ...base,
        decision,
        approvedEdit: true,
      });
      if (output) {
        guard.filter(output);
      }
      expect(guard.isComplete()).toBe(false);
      expect(guard.text()).toContain("could not verify the edit");
    }
    const guard = createDocumentOutcome({
      ...base,
      decision,
      approvedEdit: true,
    });
    guard.filter(edited);
    expect(guard.isComplete()).toBe(true);
    expect(guard.text()).toContain("same document");
  });
  it("binds a requested full read to the newest saved id, before masking its body", () => {
    const guard = createDocumentOutcome({
      ...base,
      lang: "ar",
      editRequested: true,
      readRequested: true,
    });
    const mask = documentReceiptFilter();
    const visible: ReturnType<typeof mask>[] = [];
    for (const chunk of [create, created, edit, edited, read, content]) {
      expect(guard.isComplete()).toBe(false);
      const output = guard.filter(chunk);
      if (output) {
        visible.push(mask(output));
      }
    }
    expect(guard.isComplete()).toBe(true);
    expect(guard.text()).toContain("حُفظ التعديل في المستند نفسه");
    expect(JSON.stringify(visible)).not.toContain("Private body");
    const receipt = JSON.stringify(guard.finish());
    expect(receipt).not.toContain("Private");
    expect(receipt).not.toContain(id);
  });
  it.each([
    { id: "other", content: "other", truncated: false },
    { id, truncated: true, content: "excerpt" },
    { id, truncated: false, content: "" },
  ])("requires a complete read %j", (output) => {
    const guard = createDocumentOutcome({ ...base, readRequested: true });
    for (const chunk of [create, created, read, { ...content, output }]) {
      guard.filter(chunk);
    }
    expect(guard.isComplete()).toBe(false);
    expect(guard.text()).toContain("could not verify a full read");
  });
  it("invalidates an earlier read and refuses incomplete, failed or conflicting edits", () => {
    const guard = createDocumentOutcome({
      ...base,
      editRequested: true,
      readRequested: true,
    });
    for (const chunk of [create, created, read, content, edit, edited]) {
      guard.filter(chunk);
    }
    expect(guard.isComplete()).toBe(false);
    const blocked = createDocumentOutcome({ ...base, editRequested: true });
    for (const chunk of [create, created, edit]) {
      blocked.filter(chunk);
    }
    expect(blocked.isComplete()).toBe(false);
    blocked.filter({
      type: "tool-output-error",
      toolCallId: "edit",
      errorText: "Private failure",
    });
    expect(blocked.isComplete()).toBe(false);
    expect(blocked.text()).not.toContain("Private failure");
    expect(blocked.text()).toContain("could not verify the edit");
  });
});
