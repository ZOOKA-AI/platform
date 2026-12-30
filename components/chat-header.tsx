"use client";

import { LayoutGrid } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo } from "react";
import { useWindowSize } from "usehooks-ts";
import { ConnectorStatusPanel } from "@/components/agent/connector-status-panel";
import { useBilling } from "@/components/billing-provider";
import { ManageAccountButton } from "@/components/manage-account-button";
import { SidebarToggle } from "@/components/sidebar-toggle";
import { Button } from "@/components/ui/button";
import { UpgradeButton } from "@/components/upgrade-button";
import { NotificationCenter } from "@/components/workspace/notification-center";
import { WORKSPACE_VIEW_HOME_HREF } from "@/lib/navigation/workspace-modes";
import { PlusIcon } from "./icons";
import { useSidebar } from "./ui/sidebar";
import { VisibilitySelector, type VisibilityType } from "./visibility-selector";

function PureChatHeader({
  chatId,
  selectedVisibilityType,
  isReadonly,
}: {
  chatId: string;
  selectedVisibilityType: VisibilityType;
  isReadonly: boolean;
}) {
  const router = useRouter();
  const { open } = useSidebar();
  const { isGuest, lang } = useBilling();
  const toolsLabel =
    lang === "ar" ? "أوضاع وأدوات مساحة العمل" : "Workspace views and tools";
  const newChatLabel = lang === "ar" ? "محادثة جديدة" : "New chat";

  const { width: windowWidth } = useWindowSize();

  return (
    <header className="bg-background sticky top-0 flex min-w-0 flex-wrap items-center gap-1 px-2 py-1.5 sm:gap-2">
      <SidebarToggle />
      {!isGuest && (
        <Button
          asChild
          className="size-11 shrink-0"
          size="icon"
          variant="ghost"
        >
          <Link
            aria-label={toolsLabel}
            data-testid="workspace-view-entry"
            href={WORKSPACE_VIEW_HOME_HREF}
            prefetch={false}
            title={toolsLabel}
          >
            <LayoutGrid aria-hidden="true" className="size-5" />
          </Link>
        </Button>
      )}

      {(!open || windowWidth < 768) && (
        <Button
          className="order-2 min-h-11 min-w-11 shrink-0 px-2 md:order-1 md:min-h-8 md:min-w-8"
          onClick={() => {
            router.push("/");
            router.refresh();
          }}
          title={newChatLabel}
          variant="outline"
        >
          <PlusIcon />
          <span className="sr-only sm:not-sr-only md:sr-only">
            {newChatLabel}
          </span>
        </Button>
      )}

      {!isReadonly && !isGuest && (
        <VisibilitySelector
          chatId={chatId}
          className="order-1 md:order-2"
          selectedVisibilityType={selectedVisibilityType}
        />
      )}

      <div className="order-3 ms-auto flex min-w-0 items-center gap-1 sm:gap-2">
        {!isReadonly && !isGuest && <ConnectorStatusPanel chatId={chatId} />}
        {!isGuest && <NotificationCenter />}
        <ManageAccountButton />
        <UpgradeButton />
      </div>
    </header>
  );
}

export const ChatHeader = memo(PureChatHeader, (prevProps, nextProps) => {
  return (
    prevProps.chatId === nextProps.chatId &&
    prevProps.selectedVisibilityType === nextProps.selectedVisibilityType &&
    prevProps.isReadonly === nextProps.isReadonly
  );
});
