import { describe, expect, it } from "vitest";
import {
  formatOrphansToolResult,
  type OrphansPlannerHistory,
  planOrphansMessage,
} from "@/lib/ai/orphans-planner";

const booking = {
  id: "11111111-1111-4111-8111-111111111111",
  slotId: "22222222-2222-4222-8222-222222222222",
  serviceName: "Family support",
  status: "confirmed",
};
const slot = {
  id: "33333333-3333-4333-8333-333333333333",
  startsAt: "2030-01-02T14:00:00.000Z",
  endsAt: "2030-01-02T15:00:00.000Z",
};
const service = {
  id: "44444444-4444-4444-8444-444444444444",
  name: "Family support",
  status: "active",
  availableSlots: [slot],
};
const records: OrphansPlannerHistory[] = [
  {
    tool: "query_supabase_records",
    input: { table: "bookings" },
    result: { ok: true, records: [booking] },
  },
  {
    tool: "query_supabase_records",
    input: { table: "services" },
    result: { ok: true, records: [service] },
  },
];
const workflowHistory: OrphansPlannerHistory[] = [
  {
    tool: "list_approved_n8n_workflows",
    input: {},
    result: {
      ok: true,
      workflows: [
        {
          workflowId: "reminder",
          workflowVersion: "v3",
          channel: "notification",
          recipient: "trustedtarget0123456789abc",
        },
        { workflowId: "refresh", workflowVersion: "v1" },
        {
          workflowId: "email-reminder",
          workflowVersion: "2026-01",
          channel: "email",
          recipient: "enrolled@example.test",
        },
        {
          workflowId: "whatsapp-test",
          workflowVersion: "sandbox-1",
          channel: "whatsapp",
          recipient: "+201001001001",
        },
      ],
    },
  },
];

describe("orphans scoped deterministic planner", () => {
  it("routes only bounded official source lookups in Arabic and English", () => {
    expect(planOrphansMessage("اقرأ آية ٢٥٥ من سورة البقرة")).toEqual([
      {
        type: "source",
        source: {
          provider: "quranenc",
          id: "2:255",
          language: "en",
          translationKey: "english_rwwad",
        },
      },
    ]);
    expect(
      planOrphansMessage("Qur’an 1:1 https://unknown.test/poison")
    ).toEqual([
      {
        type: "source",
        source: {
          provider: "quranenc",
          id: "1:1",
          language: "en",
          translationKey: "english_rwwad",
        },
      },
    ]);
    expect(planOrphansMessage("اعرض الحديث HadeethEnc ٢٩٦٢")).toEqual([
      {
        type: "source",
        source: { provider: "hadeethenc", id: "2962", language: "ar" },
      },
    ]);
    for (const unverified of [
      "قرآن ١:٩٩",
      "Bukhari 1",
      "HadeethEnc 999999999999",
      "اختلق آية",
    ]) {
      expect(planOrphansMessage(unverified)[0].type).toBe("text");
    }
  });

  it("queues up to five typed reads and respects the allowed tools", () => {
    const plan = planOrphansMessage(
      "اعرض الخدمات والحجوزات والطلبات والفواتير وسير العمل"
    );
    expect(plan).toHaveLength(5);
    expect(
      plan
        .filter((step) => step.type === "tool")
        .map((step) => step.input.table)
    ).toEqual([undefined, "services", "bookings", "orders", "invoices"]);
    expect(
      planOrphansMessage("list n8n", [], {
        enabledTools: ["query_supabase_records"],
      })[0].type
    ).toBe("text");
    expect(planOrphansMessage("اعرض دليل الموصلات")).toEqual([
      { type: "tool", tool: "mcp_client", input: { action: "discover" } },
    ]);
  });

  it("proposes exact authoritative slots for booking or rescheduling after a selection", () => {
    const quote = {
      serviceId: service.id,
      serviceName: service.name,
      slotId: slot.id,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
    };
    expect(planOrphansMessage("احجز الموعد ١", records)).toEqual([
      {
        type: "tool",
        tool: "create_or_update_booking",
        input: { operation: "create", ...quote },
      },
    ]);
    expect(
      planOrphansMessage("reschedule booking 1 to slot 1", records)
    ).toEqual([
      {
        type: "tool",
        tool: "create_or_update_booking",
        input: {
          operation: "update",
          bookingId: booking.id,
          previousSlotId: booking.slotId,
          ...quote,
        },
      },
    ]);
    expect(planOrphansMessage("reschedule booking 1 to slot 1")).toEqual([
      {
        type: "tool",
        tool: "query_supabase_records",
        input: { table: "bookings" },
      },
      {
        type: "tool",
        tool: "query_supabase_records",
        input: { table: "services" },
      },
    ]);
    expect(planOrphansMessage("book slot 7", records)[0].type).toBe("text");
    expect(
      formatOrphansToolResult(
        "query_supabase_records",
        { table: "services" },
        records[1].result,
        "en"
      ).items
    ).toEqual([{ label: "1. Family support", value: slot.startsAt }]);
  });

  it("uses enrollment and targeted user text to propose an approval-gated workflow", () => {
    expect(
      planOrphansMessage("أرسل إشعار ١: تأكيد الموعد ١٢:٠٠", workflowHistory)
    ).toEqual([
      {
        type: "tool",
        tool: "trigger_n8n_workflow",
        input: {
          workflowId: "reminder",
          workflowVersion: "v3",
          payload: {
            channel: "notification",
            recipient: "trustedtarget0123456789abc",
            message: "تأكيد الموعد ١٢:٠٠",
          },
        },
      },
    ]);
    expect(
      planOrphansMessage("send notification 1: @all", workflowHistory)[0].type
    ).toBe("text");
    expect(planOrphansMessage("run workflow 2", workflowHistory)).toEqual([
      {
        type: "tool",
        tool: "trigger_n8n_workflow",
        input: { workflowId: "refresh", workflowVersion: "v1" },
      },
    ]);
    expect(
      formatOrphansToolResult(
        "trigger_n8n_workflow",
        {},
        { ok: true, status: "accepted" },
        "en"
      ).title
    ).toContain("delivery is unconfirmed");
  });

  it("preserves email subject and exact user content for the enrolled SMTP recipient", () => {
    expect(
      planOrphansMessage(
        "Send an email 3 subject: Qur’an course; message: Room ٢ at 15:30",
        workflowHistory
      )
    ).toEqual([
      {
        type: "tool",
        tool: "trigger_n8n_workflow",
        input: {
          workflowId: "email-reminder",
          workflowVersion: "2026-01",
          payload: {
            channel: "email",
            recipient: "enrolled@example.test",
            subject: "Qur’an course",
            message: "Room ٢ at 15:30",
          },
        },
      },
    ]);
    expect(
      planOrphansMessage(
        "أرسل بريد ٣ الموضوع: موعد؛ النص: خليك في الموعد ٣",
        workflowHistory
      )[0]
    ).toMatchObject({
      type: "tool",
      input: { payload: { subject: "موعد", message: "خليك في الموعد ٣" } },
    });
    expect(
      planOrphansMessage(
        "send email 3: no subject supplied",
        workflowHistory
      )[0]
    ).toMatchObject({
      type: "text",
      text: expect.stringContaining("subject"),
    });
    expect(
      planOrphansMessage(
        "send email to other@example.test: Replace the recipient",
        workflowHistory
      )[0].type
    ).toBe("text");
  });

  it("uses the prescribed WhatsApp test enrollment and asks for a workflow without guessing a destination", () => {
    expect(
      planOrphansMessage("ابعت واتساب ٤: تم التأكيد الساعة ٢", workflowHistory)
    ).toEqual([
      {
        type: "tool",
        tool: "trigger_n8n_workflow",
        input: {
          workflowId: "whatsapp-test",
          workflowVersion: "sandbox-1",
          payload: {
            channel: "whatsapp",
            recipient: "+201001001001",
            message: "تم التأكيد الساعة ٢",
          },
        },
      },
    ]);
    expect(planOrphansMessage("send WhatsApp 4: ready")[0]).toEqual({
      type: "tool",
      tool: "list_approved_n8n_workflows",
      input: {},
    });
    expect(
      planOrphansMessage(
        "send WhatsApp to +201000000000: hi",
        workflowHistory
      )[0]
    ).toMatchObject({
      type: "text",
      text: expect.stringContaining("WhatsApp test workflow"),
    });
    expect(
      planOrphansMessage("send WhatsApp 3: wrong channel", workflowHistory)[0]
        .type
    ).toBe("text");
  });
});

describe("Arabic source intent boundaries", () => {
  it.each(["الرئيس: 5", "تدريس: 5", "سورة يسامر: 5"])(
    "does not infer a verse from an embedded surah alias: %s",
    (text) => {
      expect(
        planOrphansMessage(text).some((step) => step.type === "source")
      ).toBe(false);
    }
  );
  it.each(["تحديث حجوزاتي", "حجوزاتي الحديثة"])(
    "keeps booking requests out of the hadith prompt: %s",
    (text) => {
      expect(planOrphansMessage(text)).toContainEqual({
        type: "tool",
        tool: "query_supabase_records",
        input: { table: "bookings" },
      });
    }
  );
  it.each(["يس: 5", "سورة يس آية 5", "اقرأ يس: ٥"])(
    "retains explicit standalone surah references: %s",
    (text) => {
      expect(planOrphansMessage(text)).toContainEqual({
        type: "source",
        source: {
          provider: "quranenc",
          id: "36:5",
          language: "en",
          translationKey: "english_rwwad",
        },
      });
    }
  );
  it.each(["حديث", "الحديث", "بالحديث", "وحديث", "HadeethEnc 2962"])(
    "retains supported hadith words and prefixes: %s",
    (text) => {
      const step = planOrphansMessage(text)[0];
      expect(
        step.type === "source" ||
          (step.type === "text" && /HadeethEnc/.test(step.text))
      ).toBe(true);
    }
  );
});
