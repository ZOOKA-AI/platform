import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlatformToolPart } from "@/components/agent/platform-tool-part";
import { KnowledgeFileUpload } from "@/components/knowledge-file-upload";
import {
  platformToolFromPart,
  structuredSummarySchema,
} from "@/lib/ai/platform-cards";

type Props = ComponentProps<typeof PlatformToolPart>;
function render(props: Pick<Props, "name" | "part"> & Partial<Props>) {
  return renderToStaticMarkup(
    createElement(PlatformToolPart, {
      isLoading: false,
      isReadonly: false,
      lang: "en",
      respond: vi.fn(),
      ...props,
    })
  );
}
const id = "3b5b1619-11b1-4b7c-bcb6-07248c470e49";
const slot = {
  serviceId: id,
  slotId: id,
  serviceName: "Design / تصميم",
  startsAt: "2026-12-10T12:00:00+02:00",
  endsAt: "2026-12-10T13:00:00+02:00",
};
const state = "output-available";
describe("workspace tools in chat", () => {
  it("counts a rejected dynamic connector response as a failed tool in Work Assistant", async () => {
    const { getWorkAssistantProgress } = await import(
      "@/lib/ai/work-assistant-progress"
    );
    const result = getWorkAssistantProgress({
      lang: "en",
      status: "ready",
      messages: [
        {
          id: "assistant",
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "mcp_client",
              toolCallId: "read",
              state: "output-available",
              input: {},
              output: { ok: false, code: "not_connected" },
            },
          ],
        },
      ],
    });
    expect(result).toContain("Tool results: 0; tool errors: 1");
  });
  it("identifies both SDK tool encodings without treating object prototype names as tools", () => {
    expect(platformToolFromPart({ type: "tool-query_supabase_records" })).toBe(
      "query_supabase_records"
    );
    expect(
      platformToolFromPart({
        type: "dynamic-tool",
        toolName: "search_knowledge_base",
      })
    ).toBe("search_knowledge_base");
    expect(platformToolFromPart({ type: "tool-constructor" })).toBeUndefined();
  });
  it("distinguishes an unavailable knowledge search from an empty result", () => {
    for (const lang of ["en", "ar"] as const) {
      const html = render({
        name: "search_knowledge_base",
        lang,
        part: {
          state,
          output: { results: [], error: "knowledge_search_unavailable" },
        },
      });
      expect(html).toContain(
        lang === "en" ? "currently unavailable" : "غير متاح حاليًا"
      );
      expect(html).not.toContain(
        lang === "en" ? "No matching documents" : "لا توجد نتائج مطابقة"
      );
    }
  });
  it("renders a quiet localized status while streaming and removes it after interruption or completion", () => {
    const name = "search_knowledge_base";
    const part = {
      state: "input-streaming",
      input: { query: "private phrase" },
    };
    const html = render({ name, part, isLoading: true, lang: "ar" });
    expect(html).toContain('role="status"');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("البحث في قاعدة المعرفة");
    expect(html).not.toContain("private phrase");
    expect(html).not.toContain(name);
    expect(render({ name, part })).toBe("");
    expect(
      render({
        name,
        part: { state, output: { results: [] } },
        isLoading: true,
      })
    ).toContain("No matching documents");
  });
  it("shows exact service and time before approval; read-only sessions cannot approve", () => {
    const name = "create_or_update_booking";
    const part = {
      state: "approval-requested",
      input: { ...slot, operation: "create" },
      approval: { id: "approval-1" },
    };
    const html = render({ name, part });
    expect(html).toContain("Confirm new booking");
    expect(html).toContain("Design / تصميم");
    expect(html).toContain("10:00");
    expect(html).toContain("Approve and run");
    expect(html).not.toContain("Booking confirmed");
    expect(render({ name, part, isReadonly: true })).not.toContain("<button");
    expect(
      render({ name, part: { ...part, input: { operation: "create" } } })
    ).not.toContain("<button");
  });
  it("renders a confirmed booking only from a valid completed result", () => {
    const name = "create_or_update_booking";
    const approval = { id: "approval-1", approved: true };
    expect(
      render({ name, part: { state: "approval-responded", approval } })
    ).toContain("has not arrived");
    expect(render({ name, part: { state: "output-denied" } })).toContain(
      "Request declined"
    );
    expect(
      render({
        name,
        part: { state, output: { ok: false, error: "internal-secret" } },
      })
    ).not.toContain("internal-secret");
    const output = {
      ok: true,
      operation: "create",
      booking: { ...slot, id, status: "confirmed" },
    };
    const html = render({ name, part: { state, output }, isLoading: true });
    expect(html).toContain("Booking confirmed");
    expect(html).toContain(id);
    expect(html).not.toContain("Processing the booking");
  });
  it("shows an expired approval bilingually and removes both actions from older proposals", () => {
    const name = "create_or_update_booking";
    const part = {
      state: "approval-requested",
      input: { ...slot, operation: "create" },
      approval: { id: "approval-1" },
    };
    for (const lang of ["en", "ar"] as const) {
      const html = render({ name, part, lang, approvalExpired: true });
      expect(html).toContain(
        lang === "ar"
          ? "انتهت صلاحية طلب الموافقة"
          : "This approval request expired"
      );
      expect(html).toContain("Design / تصميم");
      expect(html).not.toContain("<button");
    }
    expect(render({ name, part })).toContain("Approve and run");
    expect(
      render({ name, part: { ...part, input: {} }, approvalExpired: true })
    ).toContain("This approval request expired");
  });
  it("reveals the workflow version to approve, redacts sensitive inputs, and distinguishes accepted from completed", () => {
    const name = "trigger_n8n_workflow";
    const html = render({
      name,
      part: {
        state: "approval-requested",
        approval: { id },
        input: {
          workflowId: "inventory",
          workflowVersion: "v9",
          payload: {
            region: "Dubai",
            apiKey: "sensitivevalue",
            recipient: "fixture@example.invalid",
            message: `${"a".repeat(300)}final words`,
            channel: "email",
            subject: "Fixture message",
          },
        },
      },
    });
    expect(html).toContain("v9");
    expect(html).toContain("Dubai");
    expect(html).toContain("Hidden value");
    expect(html).not.toContain("sensitivevalue");
    for (const detail of [
      "fixture@example.invalid",
      "final words",
      "email",
      "Fixture message",
    ]) {
      expect(html).toContain(detail);
    }
    const accepted = render({
      name,
      part: {
        state,
        output: { ok: true, workflowId: "inventory", status: "accepted" },
      },
    });
    expect(accepted).toContain("Workflow request accepted");
    expect(accepted).not.toMatch(/complet/i);
  });
  it("allows summaries and pricing tables with plain-text content and bounded fields", () => {
    const name = "present_structured_summary";
    const card = {
      kind: "pricing_table",
      title: "الأسعار",
      items: [{ label: "<img src=x>", value: "AED 23" }],
      nextStepNote: "<script>hi</script>",
    };
    const html = render({
      name,
      lang: "ar",
      part: { state, output: { success: true, card } },
    });
    expect(html).toContain("<table");
    expect(html).toContain("AED 23");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<img");
    expect(
      structuredSummarySchema.safeParse({ ...card, items: [] }).success
    ).toBe(false);
    expect(
      structuredSummarySchema.safeParse({ ...card, href: "bad" }).success
    ).toBe(false);
  });
  it("displays only the fields intended for users and links to a validated local knowledge source", () => {
    const records = render({
      name: "query_supabase_records",
      part: {
        state,
        output: {
          ok: true,
          table: "invoices",
          hasMore: true,
          records: [{ id, reference: "INV-23", secret: "internalvalue" }],
        },
      },
    });
    expect(records).toContain("INV-23");
    expect(records).toContain("More records");
    expect(records).not.toContain("internalvalue");
    const hits = render({
      name: "search_knowledge_base",
      part: {
        state,
        output: {
          results: [
            {
              title: "دليل",
              documentId: id,
              source: "project_document",
              excerpt: "<img>",
              url: "javascript:alert(1)",
            },
          ],
        },
      },
    });
    expect(hits).toContain(`href="/workspace/documents/${id}"`);
    expect(hits).not.toContain("javascript");
    expect(hits).toContain("&lt;img&gt;");
  });
  it("offers a workspace text upload in each language with explicit formats and limits", () => {
    for (const lang of ["en", "ar"] as const) {
      const html = renderToStaticMarkup(
        createElement(KnowledgeFileUpload, { lang })
      );
      expect(html).toContain('accept=".txt,.md"');
      expect(html).toContain(
        lang === "ar" ? "معرفة مساحة العمل" : "workspace knowledge file"
      );
      expect(html).toContain("64");
      expect(html).toContain("UTF-8");
    }
  });
});
