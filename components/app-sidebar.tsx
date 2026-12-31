"use client";

import {
  Cable,
  ChevronDown,
  LayoutGrid,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { User } from "next-auth";
import { useState } from "react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { unstable_serialize } from "swr/infinite";
import { useBilling } from "@/components/billing-provider";
import { ZookaLogoV2 } from "@/components/brand/zooka-logo";
import { PlusIcon, TrashIcon } from "@/components/icons";
import { ManageAccountButton } from "@/components/manage-account-button";
import { AppOptions } from "@/components/pwa-install";
import { RenameWorkspaceDialog } from "@/components/rename-workspace-dialog";
import {
  getChatHistoryPaginationKey,
  SidebarHistory,
} from "@/components/sidebar-history";
import { SidebarUserNav } from "@/components/sidebar-user-nav";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { UpgradeButton } from "@/components/upgrade-button";
import { WorkspaceNavigationSearch } from "@/components/workspace-navigation-search";
import { copy } from "@/lib/copy";
import {
  isWorkspaceNavigationPath,
  normalizeWorkspaceNavigationPath,
  workspaceNavigationFor,
  navigationSections as workspaceNavigationSections,
} from "@/lib/navigation";
import {
  adminNavItems,
  adminNavSectionLabel,
} from "@/lib/navigation/admin-nav";
import { SITE_NAME } from "@/lib/site";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export function AppSidebar({
  user,
  workspaceName,
  role,
  isPlatformAdmin,
  isGuest,
}: {
  user: User | undefined;
  workspaceName?: string;
  role?: "owner" | "admin" | "member";
  isPlatformAdmin: boolean;
  isGuest?: boolean;
}) {
  const { lang, canUseAgentMode, hasAgentPlan, agentRunsRemaining } =
    useBilling();
  const t = copy[lang];
  const isArabic = lang === "ar";
  const canRename = role === "owner" || role === "admin";
  const [showRenameDialog, setShowRenameDialog] = useState(false);
  const router = useRouter();
  const pathname = normalizeWorkspaceNavigationPath(usePathname() ?? "/");
  const { setOpenMobile, state, isMobile, toggleSidebar } = useSidebar();
  // Collapsed on a desktop screen = a narrow rail of center icons, never nothing:
  // navigation must stay reachable whatever the saved sidebar state is.
  const rail = state === "collapsed" && !isMobile;
  const CollapseIcon = isArabic ? PanelRightClose : PanelLeftClose;
  const ExpandIcon = isArabic ? PanelRightOpen : PanelLeftOpen;
  const collapseLabel = isArabic ? "طي الشريط الجانبي" : "Collapse sidebar";
  const expandLabel = isArabic ? "توسيع الشريط الجانبي" : "Expand sidebar";
  const { mutate } = useSWRConfig();
  const [showDeleteAllDialog, setShowDeleteAllDialog] = useState(false);
  const workAssistantHref = canUseAgentMode
    ? "/?mode=work"
    : isGuest
      ? "/pricing"
      : "/workspace/billing";
  const navItems = workspaceNavigationFor(isPlatformAdmin, role).filter(
    (item) => item.id !== "n8n-admin"
  );
  const navigationSections: {
    id: string;
    centerIcon?: React.ReactNode;
    label: string;
    items: {
      href: string;
      icon: React.ReactNode;
      label: string;
      title: string | undefined;
    }[];
  }[] = workspaceNavigationSections.map((section) => ({
    id: section.id,
    centerIcon: <section.icon />,
    label: isArabic ? section.labelAr : section.labelEn,
    items: navItems
      .filter((item) => item.section === section.id)
      .map((item) => ({
        href: item.id === "work-assistant" ? workAssistantHref : item.href,
        icon: <item.icon />,
        label: isArabic ? item.labelAr : item.labelEn,
        title:
          item.id === "work-assistant"
            ? canUseAgentMode
              ? isArabic
                ? `متبقي ${agentRunsRemaining.toLocaleString(lang)} من تشغيلات الوكيل هذا الشهر.`
                : `${agentRunsRemaining.toLocaleString(lang)} agent runs remaining this month.`
              : hasAgentPlan
                ? isArabic
                  ? "تم بلوغ الحد الشهري لتشغيلات الوكيل. راجع الباقة والاستخدام."
                  : "Monthly agent run limit reached. See Plan and usage."
                : isArabic
                  ? "يتطلب مساعد العمل خطة Pro أو Business."
                  : "Work assistant requires a Pro or Business plan."
            : undefined,
      })),
  }));
  // Admin-only entries are appended rather than inlined in the list above, so nothing renders for a
  // member even if a future edit forgets a role check: the items simply do not exist for them.
  const adminItems = adminNavItems(role).map((item) => ({
    href: item.href,
    icon: <Cable />,
    label: isArabic ? item.labelAr : item.labelEn,
    title: undefined,
  }));
  if (adminItems.length > 0) {
    // Join the existing "Administration" center instead of adding a second section with the
    // same label (the sidebar showed "الإدارة" twice for workspace owners).
    const adminSection = navigationSections.find(
      (section) => section.id === "admin"
    );
    if (adminSection) {
      adminSection.items.push(
        ...adminItems.filter(
          (item) =>
            !adminSection.items.some((existing) => existing.href === item.href)
        )
      );
    } else {
      navigationSections.push({
        id: "workspace-admin",
        label: adminNavSectionLabel(isArabic),
        items: adminItems,
      });
    }
  }

  if (!isWorkspaceNavigationPath(pathname)) {
    return null;
  }

  const handleDeleteAll = () => {
    const deletePromise = fetch("/api/history", {
      method: "DELETE",
    });

    toast.promise(deletePromise, {
      loading: isArabic ? "جارٍ حذف كل المحادثات…" : "Deleting all chats…",
      success: () => {
        mutate(unstable_serialize(getChatHistoryPaginationKey));
        setShowDeleteAllDialog(false);
        router.replace("/");
        router.refresh();
        return isArabic
          ? "حُذفت كل المحادثات بنجاح"
          : "All chats deleted successfully";
      },
      error: isArabic ? "تعذّر حذف كل المحادثات" : "Failed to delete all chats",
    });
  };

  const isActiveHref = (href: string) =>
    href !== "/" &&
    (pathname === href ||
      pathname.startsWith(`${href.split("#")[0].split("?")[0]}/`));
  const visibleSections = navigationSections.filter(
    (section) => section.items.length > 0
  );

  if (rail) {
    return (
      <Sidebar
        className="group-data-[side=left]:border-e-0 group-data-[side=right]:border-s-0"
        collapsible="icon"
        data-testid="sidebar-rail"
        side={lang === "ar" ? "right" : "left"}
      >
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                aria-label={expandLabel}
                data-testid="sidebar-expand"
                onClick={toggleSidebar}
                tooltip={expandLabel}
              >
                <ExpandIcon />
                <span>{expandLabel}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <WorkspaceNavigationSearch
                compact
                isPlatformAdmin={isPlatformAdmin}
                onNavigate={() => setOpenMobile(false)}
                role={role}
                workAssistantHref={workAssistantHref}
              />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <nav aria-label={isArabic ? "التنقل الرئيسي" : "Main navigation"}>
            <SidebarMenu className="px-2">
              {visibleSections.map((section) => {
                const target = section.items[0];
                return (
                  <SidebarMenuItem key={section.id}>
                    <SidebarMenuButton
                      asChild
                      isActive={section.items.some((item) =>
                        isActiveHref(item.href)
                      )}
                      tooltip={section.label}
                    >
                      <Link
                        aria-label={section.label}
                        data-rail-center={section.id}
                        href={target.href}
                      >
                        {section.centerIcon ?? <LayoutGrid />}
                        <span>{section.label}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </nav>
        </SidebarContent>
      </Sidebar>
    );
  }

  return (
    <>
      <Sidebar
        className="group-data-[side=left]:border-e-0 group-data-[side=right]:border-s-0"
        collapsible="icon"
        side={lang === "ar" ? "right" : "left"}
      >
        <SidebarHeader>
          <SidebarMenu>
            <div className="flex flex-row items-center justify-between">
              <Link
                className="flex flex-row items-center gap-3"
                href="/"
                onClick={() => {
                  setOpenMobile(false);
                }}
              >
                <ZookaLogoV2 height={28} />
                <span className="hover:bg-muted cursor-pointer rounded-md px-2 text-lg font-semibold">
                  {SITE_NAME}
                </span>
              </Link>
              <div className="flex flex-row gap-1">
                {!isMobile && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label={collapseLabel}
                        className="h-8 p-1 md:h-fit md:p-2"
                        data-testid="sidebar-collapse"
                        onClick={toggleSidebar}
                        type="button"
                        variant="ghost"
                      >
                        <CollapseIcon className="size-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent align="end" className="hidden md:block">
                      {collapseLabel}
                    </TooltipContent>
                  </Tooltip>
                )}
                {user && (role === "owner" || role === "admin") && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        aria-label="Delete all chats"
                        className="h-8 p-1 md:h-fit md:p-2"
                        onClick={() => setShowDeleteAllDialog(true)}
                        type="button"
                        variant="ghost"
                      >
                        <TrashIcon />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent align="end" className="hidden md:block">
                      Delete All Chats
                    </TooltipContent>
                  </Tooltip>
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label="New chat"
                      className="h-8 p-1 md:h-fit md:p-2"
                      onClick={() => {
                        setOpenMobile(false);
                        router.push("/");
                        router.refresh();
                      }}
                      type="button"
                      variant="ghost"
                    >
                      <PlusIcon />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent align="end" className="hidden md:block">
                    New Chat
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>
          </SidebarMenu>
          <div className="px-2 pt-2">
            <WorkspaceNavigationSearch
              isPlatformAdmin={isPlatformAdmin}
              onNavigate={() => setOpenMobile(false)}
              role={role}
              workAssistantHref={workAssistantHref}
            />
          </div>
        </SidebarHeader>
        <SidebarContent className="gap-1 pb-[calc(3.5rem+env(safe-area-inset-bottom))]">
          {user && (
            <div className="mx-2 rounded-md border p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <p
                  className="truncate font-medium"
                  data-testid="workspace-name"
                >
                  {workspaceName}
                </p>
                {canRename && (
                  <button
                    aria-label={t.rename}
                    className="text-muted-foreground shrink-0 text-xs underline"
                    data-testid="rename-workspace"
                    onClick={() => setShowRenameDialog(true)}
                    type="button"
                  >
                    {t.rename}
                  </button>
                )}
              </div>
            </div>
          )}
          <nav
            aria-label={isArabic ? "التنقل الرئيسي" : "Main navigation"}
            className="flex flex-col"
          >
            {navigationSections
              .filter((section) => section.items.length > 0)
              .map((section) => {
                // One icon per center; only the center you are in (and Chat) starts open,
                // so the sidebar stays short while every function remains one click away.
                const active = section.items.some(
                  (item) =>
                    item.href !== "/" &&
                    (pathname === item.href ||
                      pathname.startsWith(
                        `${item.href.split("#")[0].split("?")[0]}/`
                      ))
                );
                return (
                  <Collapsible
                    className="group/center"
                    defaultOpen={active || section.id === "chat"}
                    key={section.id}
                  >
                    <SidebarGroup className="py-1" data-center={section.id}>
                      <SidebarGroupLabel asChild>
                        <CollapsibleTrigger className="flex h-7 w-full items-center gap-2">
                          {section.centerIcon}
                          <span className="flex-1 text-start">
                            {section.label}
                          </span>
                          <ChevronDown className="size-4 transition-transform group-data-[state=open]/center:rotate-180" />
                        </CollapsibleTrigger>
                      </SidebarGroupLabel>
                      <CollapsibleContent>
                        <SidebarGroupContent>
                          <SidebarMenu>
                            {section.items.map((item) => (
                              <SidebarMenuItem key={item.href + item.label}>
                                <SidebarMenuButton asChild tooltip={item.label}>
                                  <Link
                                    href={item.href}
                                    onClick={() => setOpenMobile(false)}
                                    title={
                                      "title" in item ? item.title : undefined
                                    }
                                  >
                                    {item.icon}
                                    <span>{item.label}</span>
                                  </Link>
                                </SidebarMenuButton>
                              </SidebarMenuItem>
                            ))}
                          </SidebarMenu>
                        </SidebarGroupContent>
                      </CollapsibleContent>
                    </SidebarGroup>
                  </Collapsible>
                );
              })}
          </nav>
          <div className="mx-2 flex shrink-0 flex-col gap-2">
            <UpgradeButton
              className="w-full min-w-0 shrink-0"
              onNavigate={() => setOpenMobile(false)}
            />
            <ManageAccountButton className="w-full" />
            <AppOptions lang={lang} />
          </div>
          <SidebarHistory isArabic={lang === "ar"} user={user} />
        </SidebarContent>
        <SidebarFooter className="shrink-0 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          {user && !isGuest && <SidebarUserNav user={user} />}
          {isGuest && (
            <div className="flex flex-col gap-2">
              <p className="text-muted-foreground text-center text-xs">
                {t.guestNotice}
              </p>
              <Button asChild size="sm">
                <Link href="/register">{t.signUp}</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/login">{t.logIn}</Link>
              </Button>
            </div>
          )}
        </SidebarFooter>
      </Sidebar>

      {workspaceName && (
        <RenameWorkspaceDialog
          currentName={workspaceName}
          onOpenChange={setShowRenameDialog}
          open={showRenameDialog}
        />
      )}

      <AlertDialog
        onOpenChange={setShowDeleteAllDialog}
        open={showDeleteAllDialog}
      >
        <AlertDialogContent dir={isArabic ? "rtl" : "ltr"}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isArabic ? "حذف كل المحادثات؟" : "Delete all chats?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {isArabic
                ? "لا يمكن التراجع عن هذا الإجراء. ستُحذف كل محادثاتك نهائيًا من خوادمنا."
                : "This action cannot be undone. This will permanently delete all your chats and remove them from our servers."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {isArabic ? "إلغاء" : "Cancel"}
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={handleDeleteAll}
            >
              {isArabic ? "حذف الكل" : "Delete All"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
