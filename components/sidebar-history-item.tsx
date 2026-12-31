import Link from "next/link";
import { memo, useEffect, useState } from "react";
import { useBilling } from "@/components/billing-provider";
import { useChatVisibility } from "@/hooks/use-chat-visibility";
import { requestConversationVisibility } from "@/lib/chat-visibility-ui";
import type { Chat } from "@/lib/db/schema";
import {
  CheckCircleFillIcon,
  GlobeIcon,
  LockIcon,
  MoreHorizontalIcon,
  ShareIcon,
  TrashIcon,
} from "./icons";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import {
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "./ui/sidebar";

const PureChatItem = ({
  chat,
  isActive,
  isArabic,
  onDelete,
  setOpenMobile,
}: {
  chat: Chat;
  isActive: boolean;
  isArabic: boolean;
  onDelete: (chatId: string) => void;
  setOpenMobile: (open: boolean) => void;
}) => {
  const { visibilityType, setVisibilityType } = useChatVisibility({
    chatId: chat.id,
    initialVisibilityType: chat.visibility,
  });

  const { organizationId } = useBilling();
  const [pendingPublic, setPendingPublic] = useState<{
    chatId: string;
    organizationId: typeof organizationId;
    warning: string;
  } | null>(null);
  const pendingMatches =
    pendingPublic !== null &&
    pendingPublic.chatId === chat.id &&
    pendingPublic.organizationId === organizationId;

  useEffect(() => {
    setPendingPublic((current) =>
      current?.chatId === chat.id && current.organizationId === organizationId
        ? current
        : null
    );
  }, [chat.id, organizationId]);

  const requestVisibility = (next: "private" | "public") => {
    setPendingPublic(null);
    requestConversationVisibility({
      next,
      isArabic,
      confirmPublic: (warning) => {
        setPendingPublic({ chatId: chat.id, organizationId, warning });
        // Selection is not consent. Only the dialog action may dispatch public.
        return false;
      },
      request: setVisibilityType,
    });
  };

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        className="min-h-11 text-start group-has-[[data-sidebar=menu-action]]/menu-item:pr-12"
        isActive={isActive}
      >
        <Link href={`/chat/${chat.id}`} onClick={() => setOpenMobile(false)}>
          <span>{chat.title}</span>
        </Link>
      </SidebarMenuButton>

      <DropdownMenu modal={true}>
        <DropdownMenuTrigger asChild>
          <SidebarMenuAction
            aria-label={isArabic ? "خيارات المحادثة" : "Conversation options"}
            className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground top-1.5 mr-0.5 size-8"
            showOnHover={false}
          >
            <MoreHorizontalIcon />
            <span className="sr-only">
              {isArabic ? "خيارات المحادثة" : "Conversation options"}
            </span>
          </SidebarMenuAction>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" side="bottom">
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className="cursor-pointer">
              <ShareIcon />
              <span>
                {isArabic ? "الخصوصية والمشاركة" : "Privacy and sharing"}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent>
                <DropdownMenuItem
                  className="cursor-pointer flex-row justify-between"
                  onSelect={() => {
                    requestVisibility("private");
                  }}
                >
                  <div className="flex flex-row items-center gap-2">
                    <LockIcon size={12} />
                    <span>{isArabic ? "خاص" : "Private"}</span>
                  </div>
                  {visibilityType === "private" ? (
                    <CheckCircleFillIcon />
                  ) : null}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer flex-row justify-between"
                  onSelect={() => {
                    requestVisibility("public");
                  }}
                >
                  <div className="flex flex-row items-center gap-2">
                    <GlobeIcon />
                    <span>
                      {isArabic
                        ? "عام لمن لديه الرابط"
                        : "Public to anyone with link"}
                    </span>
                  </div>
                  {visibilityType === "public" ? <CheckCircleFillIcon /> : null}
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>

          <DropdownMenuItem
            className="text-destructive focus:bg-destructive/15 focus:text-destructive cursor-pointer dark:text-red-500"
            onSelect={() => onDelete(chat.id)}
          >
            <TrashIcon />
            <span>{isArabic ? "حذف" : "Delete"}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog
        onOpenChange={(open) => {
          if (!open) {
            setPendingPublic(null);
          }
        }}
        open={pendingMatches}
      >
        <AlertDialogContent dir={isArabic ? "rtl" : "ltr"}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isArabic
                ? "تأكيد مشاركة المحادثة"
                : "Confirm conversation sharing"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingPublic?.warning}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {isArabic ? "إلغاء" : "Cancel"}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!pendingMatches) {
                  return;
                }
                requestConversationVisibility({
                  next: "public",
                  isArabic,
                  confirmPublic: () => true,
                  request: setVisibilityType,
                });
                setPendingPublic(null);
              }}
            >
              {isArabic ? "تأكيد المشاركة" : "Confirm sharing"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SidebarMenuItem>
  );
};

export const ChatItem = memo(PureChatItem, (prevProps, nextProps) => {
  return (
    prevProps.chat.id === nextProps.chat.id &&
    prevProps.chat.title === nextProps.chat.title &&
    prevProps.chat.visibility === nextProps.chat.visibility &&
    prevProps.isActive === nextProps.isActive &&
    prevProps.isArabic === nextProps.isArabic &&
    prevProps.onDelete === nextProps.onDelete &&
    prevProps.setOpenMobile === nextProps.setOpenMobile
  );
});
