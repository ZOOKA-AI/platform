import { cookies } from "next/headers";
import { Suspense } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { BillingProvider } from "@/components/billing-provider";
import { BackgroundScene } from "@/components/brand/background-scene";
import { DataStreamProvider } from "@/components/data-stream-provider";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { getPlatformRole } from "@/lib/auth/platform-role";
import { platformRoleSatisfies } from "@/lib/auth/platform-role-policy";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { getWorkspaceBilling } from "@/lib/db/queries";
import { withTenantPage } from "@/lib/db/request-tenant";
import { getLang } from "@/lib/i18n";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { displayWorkspaceName } from "@/lib/workspace-name";

function LayoutImpl({ children }: { children: React.ReactNode }) {
  return (
    <DataStreamProvider>
      <Suspense
        fallback={
          <div
            className="text-muted-foreground flex h-dvh items-center justify-center"
            role="status"
          >
            <span dir="auto">جارٍ التحميل… / Loading…</span>
          </div>
        }
      >
        <TenantSidebarWrapper>{children}</TenantSidebarWrapper>
      </Suspense>
    </DataStreamProvider>
  );
}

async function SidebarWrapper({ children }: { children: React.ReactNode }) {
  const [context, cookieStore, lang] = await Promise.all([
    getWorkspaceContext(),
    cookies(),
    getLang(),
  ]);
  // A first-time visitor has no sidebar_state cookie, so an absent cookie must
  // mean "open": otherwise the desktop sidebar renders off-canvas (offcanvas
  // collapsible) with no visible trigger and workspace navigation is unreachable.
  const isCollapsed = cookieStore.get("sidebar_state")?.value === "false";

  const isGuest = !context || context.user.type === "guest";
  // Independent reads: run together rather than one after the other.
  const [billing, entitlements, platformRole] = context
    ? await Promise.all([
        getWorkspaceBilling(context.organizationId),
        getWorkspaceEntitlements(context.organizationId),
        context.user.type === "guest"
          ? Promise.resolve(null)
          : getPlatformRole(context.user.id),
      ])
    : [null, null, null];
  const subscription = billing?.subscription;
  const hasPaidPlan =
    !!subscription &&
    subscription.plan !== "free" &&
    ["active", "trialing", "past_due"].includes(subscription.status);
  // One source of truth for agent access, shared with the API routes: a paid
  // subscription, or a live launch-testing claim, which is what makes the
  // toggle available to the first registered testers without any charge.
  const isAgentPlan = entitlements?.isPaid ?? false;
  const agentRunsRemaining = entitlements?.agentRunsRemaining ?? 0;
  const canManageBilling =
    hasPaidPlan &&
    !!subscription?.externalCustomerId &&
    (context?.role === "owner" || context?.role === "admin");
  const isPlatformAdmin = platformRoleSatisfies(platformRole, "admin");

  // Keep context available when a child renders chat before a workspace is
  // resolved. Public pages still have no app chrome or additional layout box.
  if (!context) {
    return (
      <SidebarProvider
        className="contents"
        defaultOpen={!isCollapsed}
        enableKeyboardShortcut={false}
      >
        {children}
      </SidebarProvider>
    );
  }

  return (
    <BillingProvider
      value={{
        lang,
        isGuest,
        userId: context.user.id,
        organizationId: context?.organizationId ?? null,
        workspaceRole: isGuest ? null : context.role,
        isSubscribed: hasPaidPlan,
        canConnectIntegrations:
          !isGuest && (entitlements?.canConnectIntegrations ?? false),
        plan: entitlements?.plan ?? "free",
        canUseAgentMode: entitlements?.canUseAgentMode ?? false,
        hasAgentPlan: isAgentPlan,
        agentRunsRemaining,
        canManageBilling,
      }}
    >
      <SidebarProvider defaultOpen={!isCollapsed}>
        <AppSidebar
          isGuest={isGuest}
          isPlatformAdmin={isPlatformAdmin}
          role={context?.role}
          user={context?.user}
          workspaceName={
            context
              ? displayWorkspaceName(context.workspace.name, lang)
              : undefined
          }
        />
        <SidebarInset className="zk-surface-reference isolate">
          <BackgroundScene />
          {children}
          <MobileBottomNav
            isPlatformAdmin={isPlatformAdmin}
            role={context.role}
          />
        </SidebarInset>
      </SidebarProvider>
    </BillingProvider>
  );
}

// Scope the async reader itself: React renders its element after the shell returns.
const TenantSidebarWrapper = withTenantPage(SidebarWrapper);

export default LayoutImpl;
