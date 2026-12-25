import {
  hasLaunchSlot,
  isLaunchProgramOpen,
} from "@/lib/billing/launch-program";
import {
  isOwnerTestingEmail,
  ownerTestingEmails,
} from "@/lib/billing/owner-testing";
import {
  getUserEmailById,
  getWorkspaceBilling,
  getWorkspaceOwnerId,
} from "@/lib/db/queries";
import { type WorkspacePlan, workspacePlans } from "@/lib/saas/plans";
import {
  decideSubscriptionEntitlement,
  readStripeSubscriptionState,
} from "@/lib/saas/subscription-state";

export type EntitlementGrant =
  "subscription" | "owner_testing" | "launch_program" | "none";

export interface WorkspaceEntitlements {
  plan: WorkspacePlan;
  /** Why the workspace has this plan. Screens show it so the plan name never contradicts billing. */
  grant: EntitlementGrant;
  isPaid: boolean;
  /** Connection setup only; never authorizes external actions or changes a workspace role. */
  canConnectIntegrations: boolean;
  canUseAgentMode: boolean;
  agentRunsRemaining: number;
  messagesLimit: number;
}

/** Internal DB-only boundary for callers that also perform external work. */
export type EntitlementDbPhase = <T>(work: () => Promise<T>) => Promise<T>;

const freeEntitlements: WorkspaceEntitlements = {
  plan: "free",
  grant: "none",
  isPaid: false,
  canConnectIntegrations: true,
  canUseAgentMode: false,
  agentRunsRemaining: 0,
  messagesLimit: workspacePlans.free.monthlyMessages,
};

/**
 * Single source of truth for what a workspace may do. Both the UI and the API
 * routes read this, so a plan change in Stripe takes effect everywhere at once
 * without duplicating billing rules in each screen.
 */
export async function getWorkspaceEntitlements(
  organizationId: string | null | undefined,
  runDb: EntitlementDbPhase = (work) => work()
): Promise<WorkspaceEntitlements> {
  if (!organizationId) {
    // A plan capability is not authentication. Missing workspaces cannot connect;
    // every connection entry point also verifies the session and admin role.
    return { ...freeEntitlements, canConnectIntegrations: false };
  }

  // Launch testing program (first twenty accounts) and owner testing access
  // (addresses in OWNER_TESTING_EMAILS) keep full features without a
  // subscription. Checked before billing so a missing Subscription row cannot
  // block them.
  const launchOpen = isLaunchProgramOpen();
  const ownerTestingOn = ownerTestingEmails().size > 0;
  // Every path below needs the billing row, so it is read alongside the grant
  // checks instead of after them (up to four sequential round trips before).
  const reads = await runDb(async () => {
    const billingRead = getWorkspaceBilling(organizationId);
    billingRead.catch(() => undefined);
    if (launchOpen || ownerTestingOn) {
      const ownerId = await getWorkspaceOwnerId(organizationId).catch(
        () => null
      );
      const [ownerEmail, launchSlot] = await Promise.all([
        ownerTestingOn && ownerId
          ? getUserEmailById(ownerId).catch(() => null)
          : Promise.resolve(null),
        launchOpen ? hasLaunchSlot(ownerId) : Promise.resolve(false),
      ]);
      const ownerTesting = isOwnerTestingEmail(ownerEmail);
      if (ownerTesting || (launchOpen && launchSlot)) {
        const used = await billingRead
          .then((b) => b?.usage.agentRuns ?? 0)
          .catch(() => 0);
        return {
          grant: ownerTesting
            ? ("owner_testing" as const)
            : ("launch_program" as const),
          used,
        };
      }
    }
    return { grant: null, billing: await billingRead };
  });
  if (reads.grant) {
    const launchPlan = workspacePlans.business;
    return {
      plan: "business",
      grant: reads.grant,
      isPaid: true,
      canConnectIntegrations: true,
      canUseAgentMode: true,
      agentRunsRemaining: Math.max(0, launchPlan.monthlyAgentRuns - reads.used),
      messagesLimit: launchPlan.monthlyMessages,
    };
  }

  const billing = reads.billing;
  const subscription = billing?.subscription;
  if (!subscription) {
    return freeEntitlements;
  }

  // A row whose own period has ended is not proof of anything: no live renewal webhook
  // was configured before the /admin/billing setup, so earlier renewals never reached this row.
  // A caller-supplied DB phase has finished before the Stripe request.
  // Ask Stripe once before deciding, and fall back to the
  // row plus a short grace window when Stripe cannot answer.
  const snapshot = {
    plan: subscription.plan,
    status: subscription.status,
    periodEnd: subscription.periodEnd,
    externalSubscriptionId: subscription.externalSubscriptionId,
  };
  let decision = decideSubscriptionEntitlement({ subscription: snapshot });
  if (decision.needsReconcile && subscription.externalSubscriptionId) {
    const stripeState = await readStripeSubscriptionState(
      subscription.externalSubscriptionId
    );
    if (stripeState) {
      decision = decideSubscriptionEntitlement({
        subscription: snapshot,
        stripeState,
      });
    }
  }
  if (!decision.entitled) {
    return freeEntitlements;
  }

  const plan =
    workspacePlans[subscription.plan as WorkspacePlan] ?? workspacePlans.free;
  const agentRunsRemaining = Math.max(
    0,
    plan.monthlyAgentRuns - (billing?.usage.agentRuns ?? 0)
  );

  return {
    plan: subscription.plan as WorkspacePlan,
    grant: "subscription",
    isPaid: true,
    canConnectIntegrations: true,
    canUseAgentMode: agentRunsRemaining > 0,
    agentRunsRemaining,
    messagesLimit: plan.monthlyMessages,
  };
}
