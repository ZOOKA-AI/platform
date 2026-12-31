"use client";

import { type ReactNode, useMemo, useState } from "react";
import { useBilling } from "@/components/billing-provider";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useChatVisibility } from "@/hooks/use-chat-visibility";
import { requestConversationVisibility } from "@/lib/chat-visibility-ui";
import { cn } from "@/lib/utils";
import {
  CheckCircleFillIcon,
  ChevronDownIcon,
  GlobeIcon,
  LockIcon,
} from "./icons";

export type VisibilityType = "private" | "public";

const visibilities: Array<{
  id: VisibilityType;
  label: string;
  labelAr: string;
  description: string;
  descriptionAr: string;
  icon: ReactNode;
}> = [
  {
    id: "private",
    label: "Private",
    labelAr: "خاص",
    description: "Keep this conversation private",
    descriptionAr: "إبقاء هذه المحادثة خاصة",
    icon: <LockIcon />,
  },
  {
    id: "public",
    label: "Public",
    labelAr: "عام",
    description: "Anyone with the link may be able to access this chat",
    descriptionAr: "قد يتمكن أي شخص معه الرابط من الوصول إلى المحادثة",
    icon: <GlobeIcon />,
  },
];

export function VisibilitySelector({
  chatId,
  className,
  selectedVisibilityType,
}: {
  chatId: string;
  selectedVisibilityType: VisibilityType;
} & React.ComponentProps<typeof Button>) {
  const [open, setOpen] = useState(false);
  const [pendingPublic, setPendingPublic] = useState<{
    chatId: string;
    warning: string;
  } | null>(null);
  const { lang } = useBilling();
  const isArabic = lang === "ar";
  const privacyLabel = isArabic ? "خصوصية المحادثة" : "Conversation privacy";

  const { visibilityType, setVisibilityType } = useChatVisibility({
    chatId,
    initialVisibilityType: selectedVisibilityType,
  });

  const selectedVisibility = useMemo(
    () => visibilities.find((visibility) => visibility.id === visibilityType),
    [visibilityType]
  );

  const currentLabel = isArabic
    ? selectedVisibility?.labelAr
    : selectedVisibility?.label;

  return (
    <>
      <DropdownMenu
        dir={isArabic ? "rtl" : "ltr"}
        onOpenChange={setOpen}
        open={open}
      >
        <DropdownMenuTrigger
          asChild
          className={cn(
            "data-[state=open]:bg-accent data-[state=open]:text-accent-foreground w-fit",
            className
          )}
        >
          <Button
            aria-label={`${privacyLabel}: ${currentLabel ?? ""}`}
            className="min-h-11 min-w-11 shrink-0 px-2 md:min-h-8 md:min-w-8"
            data-testid="visibility-selector"
            title={privacyLabel}
            variant="outline"
          >
            {selectedVisibility?.icon}
            <span className="sr-only">{currentLabel}</span>
            <span className="hidden md:inline-flex">
              <ChevronDownIcon />
            </span>
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="start"
          className="w-[min(20rem,calc(100vw-2rem))]"
        >
          {visibilities.map((visibility) => (
            <DropdownMenuItem
              className="group/item flex flex-row items-center justify-between gap-4"
              data-active={visibility.id === visibilityType}
              data-testid={`visibility-selector-item-${visibility.id}`}
              key={visibility.id}
              onSelect={() => {
                requestConversationVisibility({
                  next: visibility.id,
                  isArabic,
                  confirmPublic: (warning) => {
                    setPendingPublic({ chatId, warning });
                    // Selection opens the dialog; it does not dispatch the change.
                    return false;
                  },
                  request: setVisibilityType,
                });
                setOpen(false);
              }}
            >
              <div className="flex flex-col items-start gap-1">
                {isArabic ? visibility.labelAr : visibility.label}
                {visibility.description && (
                  <div className="text-muted-foreground text-xs">
                    {isArabic
                      ? visibility.descriptionAr
                      : visibility.description}
                  </div>
                )}
              </div>
              <div className="text-foreground dark:text-foreground opacity-0 group-data-[active=true]/item:opacity-100">
                <CheckCircleFillIcon />
              </div>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            setPendingPublic(null);
          }
        }}
        open={pendingPublic?.chatId === chatId}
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
                if (pendingPublic?.chatId !== chatId) {
                  return;
                }
                requestConversationVisibility({
                  next: "public",
                  isArabic,
                  // This callback is reached only by the explicit dialog action.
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
    </>
  );
}
