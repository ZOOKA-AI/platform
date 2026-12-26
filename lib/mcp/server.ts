import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { generateBrandDna, readBrandDna } from "@/lib/brand/dna";
import { listAgentMemories, saveAgentMemory } from "@/lib/db/agent-memory";
import { listLeads, updateLeadStatus } from "@/lib/db/leads";
import { ensureWalletForCurrentPeriod } from "@/lib/db/token-wallets";
import { chargeAllowanceThenCredits } from "@/lib/db/wallet-charge";
import { LEAD_STATUSES } from "@/lib/leads/status";
import { withMcpWorkspace } from "@/lib/mcp/workspace";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";

/**
 * خادم MCP لمساحة عمل واحدة. كل استدعاء أداة يُخصم من محفظة التوكنز
 * بنفس مضاعفات الفوترة (1x قراءة، 5x كتابة)، ولا يرى إلا بيانات مساحته.
 */

const READ_COST = 1;
const WRITE_COST = 5;

interface ToolContext {
  usageKey?: string;
  organizationId: string;
  userId: string | null;
}

function textResult(payload: unknown) {
  return {
    content: [
      {
        text: typeof payload === "string" ? payload : JSON.stringify(payload),
        type: "text" as const,
      },
    ],
  };
}

/**
 * يضمن وجود محفظة الشهر الحالي قبل أي خصم. المساحة التي دفعت أو التي في
 * برنامج الإطلاق لها خطة تمنح توكنز، لكن المنحة كانت تُنشأ من فاتورة Stripe
 * وحدها، فبقيت مساحات كثيرة بلا محفظة فتعطّلت أدوات MCP المدفوعة.
 */
async function getPlan(context: ToolContext) {
  // Stripe reconciliation may follow the DB reads. Release the connection
  // first, then recheck membership in the operation transaction.
  const { plan } = await getWorkspaceEntitlements(
    context.organizationId,
    (work) => withMcpWorkspace(context, work)
  );
  return plan;
}

async function ensureWallet(context: ToolContext) {
  const plan = await getPlan(context);
  return await ensureWalletForCurrentPeriod(context.organizationId, plan);
}

async function charge(
  context: ToolContext,
  weighted: number,
  tool: string,
  plan: string
): Promise<
  { ok: true; remaining: number | null } | { ok: false; message: string }
> {
  const result = await chargeAllowanceThenCredits({
    key: context.usageKey,
    prepareAllowance: () =>
      ensureWalletForCurrentPeriod(context.organizationId, plan),
    organizationId: context.organizationId,
    weighted,
  });
  if (result.ok && result.duplicate) {
    return {
      ok: false,
      message:
        "سبق تسجيل تكلفة هذا الطلب. راجع نتيجة الطلب الأصلي قبل إعادة المحاولة.",
    };
  }
  if (result.ok) {
    return {
      ok: true,
      remaining: result.source === "allowance" ? result.remaining : null,
    };
  }
  return {
    message:
      result.remaining === null && result.creditBalance === null
        ? `لا توجد محفظة توكنز لهذه المساحة، فتعذّر تنفيذ ${tool}.`
        : `الرصيد لا يكفي لتنفيذ ${tool}: المطلوب ${weighted} والرصيد ${result.remaining ?? 0}${result.creditBalance === null ? "" : ` والأرصدة الإضافية ${result.creditBalance}`}.`,
    ok: false,
  };
}

function failure(text: string) {
  return { content: [{ text, type: "text" as const }], isError: true as const };
}

class ToolRefusal extends Error {}

// Only in-database operations belong inside this transaction. A failed
// statement or semantic refusal rolls back the debit and its receipt.
async function runLocalTool(
  context: ToolContext,
  weighted: number,
  tool: string,
  work: () => Promise<ReturnType<typeof textResult>>
) {
  try {
    const plan = await getPlan(context);
    return await withMcpWorkspace(
      context,
      async () => {
        // Even without a client retry id, use the transactional wallet path.
        // A distinct key preserves independent calls from legacy clients.
        const usageKey =
          context.usageKey ?? `usage:mcp:single:${crypto.randomUUID()}`;
        const paid = await charge(
          { ...context, usageKey },
          weighted,
          tool,
          plan
        );
        if (!paid.ok) {
          throw new ToolRefusal(paid.message);
        }
        return await work();
      },
      { requireAdmin: tool === "update_lead_status" }
    );
  } catch (error) {
    return failure(
      error instanceof ToolRefusal
        ? error.message
        : "تعذّر إتمام العملية في مساحة العمل. راجع صلاحيات الأداة وسجل الاستخدام."
    );
  }
}

export function buildZookaMcpServer(context: ToolContext): McpServer {
  const server = new McpServer({
    name: "zooka-ai",
    version: "1.0.0",
  });

  server.registerTool(
    "list_leads",
    {
      description:
        "اعرض ليدز مساحة العمل (اسم، هاتف، خدمة، مدينة، حالة). قراءة فقط.",
      inputSchema: {
        limit: z.number().int().min(1).max(100).optional(),
      },
      title: "قائمة الليدز",
    },
    async ({ limit }) => {
      return await runLocalTool(context, READ_COST, "list_leads", async () => {
        const leads = await listLeads(context.organizationId, limit ?? 25);
        return textResult({ count: leads.length, leads });
      });
    }
  );

  server.registerTool(
    "update_lead_status",
    {
      description: "غيّر حالة ليد واحد. كتابة تتطلب رصيداً أكبر.",
      inputSchema: {
        leadId: z.string().uuid().describe("معرّف الليد"),
        status: z.enum(LEAD_STATUSES),
      },
      title: "تحديث حالة ليد",
    },
    async ({ leadId, status }) => {
      return await runLocalTool(
        context,
        WRITE_COST,
        "update_lead_status",
        async () => {
          const updated = await updateLeadStatus(
            context.organizationId,
            leadId,
            status
          );
          if (!updated) {
            throw new ToolRefusal("لم يُعثر على الليد داخل هذه المساحة.");
          }
          return textResult({ leadId, status, updated: true });
        }
      );
    }
  );

  server.registerTool(
    "remember",
    {
      description:
        "احفظ حقيقة دائمة عن مساحة العمل ليستخدمها الوكيل في المحادثات القادمة.",
      inputSchema: {
        key: z.string().min(2).max(120),
        value: z.string().min(2).max(2000),
      },
      title: "حفظ ذكرى",
    },
    async ({ key, value }) => {
      if (!context.userId) {
        return {
          content: [
            {
              text: "المفتاح غير مرتبط بمستخدم، فلا يمكن الحفظ.",
              type: "text",
            },
          ],
          isError: true,
        };
      }
      const userId = context.userId;
      return await runLocalTool(context, WRITE_COST, "remember", async () => {
        const saved = await saveAgentMemory({
          key,
          organizationId: context.organizationId,
          userId,
          value,
        });
        return textResult({ key: saved.key, saved: true });
      });
    }
  );

  server.registerTool(
    "recall",
    {
      description: "استرجع أهم ما حُفظ عن مساحة العمل. قراءة فقط.",
      inputSchema: {
        limit: z.number().int().min(1).max(20).optional(),
      },
      title: "استرجاع الذاكرة",
    },
    async ({ limit }) => {
      return await runLocalTool(context, READ_COST, "recall", async () => {
        const memories = await listAgentMemories({
          limit: limit ?? 10,
          organizationId: context.organizationId,
        });
        return textResult({ count: memories.length, memories });
      });
    }
  );

  server.registerTool(
    "get_brand_dna",
    {
      description:
        "هوية العلامة المحفوظة لهذه المساحة (تموضع، نبرة، جمهور، عروض، إثباتات). قراءة فقط.",
      inputSchema: {},
      title: "هوية العلامة",
    },
    async () => {
      return await runLocalTool(
        context,
        READ_COST,
        "get_brand_dna",
        async () => {
          const dna = await readBrandDna(context.organizationId);
          if (!dna) {
            return textResult({ dna: null, hint: "لم تُنشأ هوية بعد." });
          }
          return textResult({ dna });
        }
      );
    }
  );

  server.registerTool(
    "generate_brand_dna",
    {
      description:
        "يقرأ موقع المساحة ويستخرج هوية العلامة ويحفظها. تكلفتها أعلى لأنها تستدعي نموذجاً.",
      inputSchema: {
        url: z.string().url().describe("رابط الموقع الكامل"),
      },
      title: "توليد هوية العلامة",
    },
    async ({ url }) => {
      if (!context.userId) {
        return failure("المفتاح غير مرتبط بمستخدم.");
      }
      try {
        const plan = await getPlan(context);
        const paid = await withMcpWorkspace(context, () =>
          charge(context, WRITE_COST * 5, "generate_brand_dna", plan)
        );
        if (!paid.ok) {
          return failure(paid.message);
        }
        const dna = await generateBrandDna({
          runDb: (work) => withMcpWorkspace(context, work),
          organizationId: context.organizationId,
          url,
          userId: context.userId,
        });
        return textResult({ dna, saved: true });
      } catch {
        return failure(
          "تعذّر إنشاء هوية العلامة. راجع سجل الاستخدام قبل إعادة المحاولة."
        );
      }
    }
  );

  server.registerTool(
    "wallet_balance",
    {
      description: "رصيد التوكنز الموزون للخطة الحالية. مجاني.",
      inputSchema: {},
      title: "رصيد المحفظة",
    },
    async () => {
      const wallet = await ensureWallet(context).catch(() => null);
      if (!wallet) {
        return textResult({ plan: null, wallet: null });
      }
      return textResult({
        periodEnd: wallet.period_end,
        periodStart: wallet.period_start,
        plan: wallet.plan,
        weightedRemaining: Number(wallet.weighted_remaining),
      });
    }
  );

  return server;
}
