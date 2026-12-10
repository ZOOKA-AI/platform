"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useBilling } from "@/components/billing-provider";
import { Button } from "@/components/ui/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  navigationSections,
  type WorkspaceNavigationRole,
  workspaceNavigationFor,
} from "@/lib/navigation";

export function WorkspaceNavigationSearch({
  isPlatformAdmin,
  role,
  workAssistantHref,
  onNavigate,
  compact = false,
}: {
  compact?: boolean;
  isPlatformAdmin: boolean;
  role?: WorkspaceNavigationRole;
  workAssistantHref: string;
  onNavigate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const items = useMemo(
    () =>
      workspaceNavigationFor(isPlatformAdmin, role).map((item) => ({
        ...item,
        href: item.id === "work-assistant" ? workAssistantHref : item.href,
      })),
    [isPlatformAdmin, role, workAssistantHref]
  );
  const { lang } = useBilling();
  const isArabic = lang === "ar";
  const labels = isArabic
    ? {
        open: "بحث في صفحات مساحة العمل",
        title: "البحث في مساحة العمل",
        placeholder: "ابحث عن صفحة أو أداة...",
        empty: "لا توجد نتائج.",
      }
    : {
        open: "Search workspace pages",
        title: "Search workspace",
        placeholder: "Search pages and tools...",
        empty: "No results found.",
      };

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (
        !event.defaultPrevented &&
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        setOpen(true);
      }
    };

    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  return (
    <>
      {compact ? (
        <Button
          aria-label={labels.open}
          className="text-muted-foreground size-8"
          data-testid="workspace-navigation-search"
          onClick={() => setOpen(true)}
          size="icon"
          title={labels.open}
          type="button"
          variant="ghost"
        >
          <Search aria-hidden="true" className="size-4" />
        </Button>
      ) : (
        <Button
          aria-label={labels.open}
          className="text-muted-foreground w-full justify-start gap-2"
          data-testid="workspace-navigation-search"
          onClick={() => setOpen(true)}
          type="button"
          variant="outline"
        >
          <Search aria-hidden="true" className="size-4" />
          <span className="min-w-0 flex-1 truncate text-start">
            {labels.open}
          </span>
          <kbd className="ms-auto hidden rounded border px-1.5 py-0.5 text-[10px] sm:inline">
            Ctrl/⌘K
          </kbd>
        </Button>
      )}
      <CommandDialog
        dir={isArabic ? "rtl" : "ltr"}
        onOpenChange={setOpen}
        open={open}
        title={labels.title}
      >
        <CommandInput
          aria-label={labels.placeholder}
          placeholder={labels.placeholder}
        />
        <CommandList>
          <CommandEmpty>{labels.empty}</CommandEmpty>
          {navigationSections.map((section) => {
            const sectionItems = items.filter(
              (item) => item.section === section.id
            );
            if (sectionItems.length === 0) {
              return null;
            }

            return (
              <CommandGroup
                heading={isArabic ? section.labelAr : section.labelEn}
                key={section.id}
              >
                {sectionItems.map((item) => {
                  const Icon = item.icon;
                  const label = isArabic ? item.labelAr : item.labelEn;
                  return (
                    <CommandItem
                      data-href={item.href}
                      data-testid="workspace-navigation-result"
                      key={item.id}
                      onSelect={() => {
                        setOpen(false);
                        onNavigate();
                        router.push(item.href);
                      }}
                      value={`${label} ${item.href}`}
                    >
                      <Icon aria-hidden="true" />
                      <span>{label}</span>
                      {item.id === "notifications" && (
                        <span className="ms-auto rounded-full border px-2 py-0.5 text-[10px]">
                          {isArabic ? "غير جاهز" : "Not ready"}
                        </span>
                      )}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            );
          })}
        </CommandList>
      </CommandDialog>
    </>
  );
}
