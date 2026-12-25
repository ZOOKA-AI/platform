"use client";

import { isToday, isYesterday, subMonths, subWeeks } from "date-fns";
import { usePathname, useRouter } from "next/navigation";
import type { User } from "next-auth";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import useSWRInfinite from "swr/infinite";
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
import { Input } from "@/components/ui/input";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  useSidebar,
} from "@/components/ui/sidebar";
import { CHAT_HISTORY_PAGE_SIZE } from "@/lib/chat-history";
import type { Chat } from "@/lib/db/schema";
import { fetcher } from "@/lib/utils";
import { LoaderIcon } from "./icons";
import { ChatItem } from "./sidebar-history-item";

interface GroupedChats {
  today: Chat[];
  yesterday: Chat[];
  lastWeek: Chat[];
  lastMonth: Chat[];
  older: Chat[];
}

export interface ChatHistory {
  chats: Chat[];
  hasMore: boolean;
}

const groupChatsByDate = (chats: Chat[]): GroupedChats => {
  const now = new Date();
  const oneWeekAgo = subWeeks(now, 1);
  const oneMonthAgo = subMonths(now, 1);

  return chats.reduce(
    (groups, chat) => {
      const chatDate = new Date(chat.createdAt);

      if (isToday(chatDate)) {
        groups.today.push(chat);
      } else if (isYesterday(chatDate)) {
        groups.yesterday.push(chat);
      } else if (chatDate > oneWeekAgo) {
        groups.lastWeek.push(chat);
      } else if (chatDate > oneMonthAgo) {
        groups.lastMonth.push(chat);
      } else {
        groups.older.push(chat);
      }

      return groups;
    },
    {
      today: [],
      yesterday: [],
      lastWeek: [],
      lastMonth: [],
      older: [],
    } as GroupedChats
  );
};

/** A local-only title filter: no server search, body search, or access expansion. */
export function filterLoadedChatTitles(
  chats: Chat[],
  query: string,
  lang: "ar" | "en"
): Chat[] {
  const needle = query.trim().normalize("NFC").toLocaleLowerCase(lang);
  if (!needle) {
    return chats;
  }

  return chats.filter((chat) =>
    chat.title.normalize("NFC").toLocaleLowerCase(lang).includes(needle)
  );
}

export function getChatHistoryPaginationKey(
  pageIndex: number,
  previousPageData: ChatHistory
) {
  if (previousPageData && previousPageData.hasMore === false) {
    return null;
  }

  if (pageIndex === 0) {
    return `/api/history?limit=${CHAT_HISTORY_PAGE_SIZE}`;
  }

  const firstChatFromPage = previousPageData.chats.at(-1);

  if (!firstChatFromPage) {
    return null;
  }

  return `/api/history?ending_before=${firstChatFromPage.id}&limit=${CHAT_HISTORY_PAGE_SIZE}`;
}

export function SidebarHistory({
  user,
  isArabic,
}: {
  user: User | undefined;
  isArabic: boolean;
}) {
  const { setOpenMobile } = useSidebar();
  const { organizationId } = useBilling();
  const pathname = usePathname();
  const id = pathname?.startsWith("/chat/") ? pathname.split("/")[2] : null;

  const {
    data: paginatedChatHistories,
    setSize,
    isValidating,
    isLoading,
    mutate,
  } = useSWRInfinite<ChatHistory>(
    user ? getChatHistoryPaginationKey : () => null,
    fetcher,
    { fallbackData: [] }
  );

  const router = useRouter();
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const searchScope = `${user?.id ?? "guest"}:${organizationId ?? ""}`;
  const [search, setSearch] = useState({ scope: searchScope, value: "" });
  const searchInputId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchHintId = `${searchInputId}-hint`;

  // Don't carry an old account/workspace's search text into another context.
  const searchQuery = search.scope === searchScope ? search.value : "";
  useEffect(() => {
    setSearch((current) =>
      current.scope === searchScope
        ? current
        : { scope: searchScope, value: "" }
    );
  }, [searchScope]);

  const hasReachedEnd = paginatedChatHistories
    ? paginatedChatHistories.some((page) => page.hasMore === false)
    : false;

  const hasEmptyChatHistory = paginatedChatHistories
    ? paginatedChatHistories.every((page) => page.chats.length === 0)
    : false;
  const loadedChats =
    paginatedChatHistories?.flatMap((page) => page.chats) ?? [];
  const displayedChatCount = loadedChats.length;
  const isFiltering = searchQuery.trim().length > 0;
  const matchingChats = filterLoadedChatTitles(
    loadedChats,
    searchQuery,
    isArabic ? "ar" : "en"
  );

  const handleDelete = () => {
    const chatToDelete = deleteId;
    const isCurrentChat = pathname === `/chat/${chatToDelete}`;

    setShowDeleteDialog(false);

    const deletePromise = fetch(`/api/chat?id=${chatToDelete}`, {
      method: "DELETE",
    });

    toast.promise(deletePromise, {
      loading: isArabic ? "جارٍ حذف المحادثة…" : "Deleting chat…",
      success: () => {
        mutate((chatHistories) => {
          if (chatHistories) {
            return chatHistories.map((chatHistory) => ({
              ...chatHistory,
              chats: chatHistory.chats.filter(
                (chat) => chat.id !== chatToDelete
              ),
            }));
          }
        });

        if (isCurrentChat) {
          router.replace("/");
          router.refresh();
        }

        return isArabic ? "حُذفت المحادثة بنجاح" : "Chat deleted successfully";
      },
      error: isArabic ? "تعذّر حذف المحادثة" : "Failed to delete chat",
    });
  };

  if (!user) {
    return (
      <SidebarGroup>
        <SidebarGroupContent>
          <div className="flex w-full flex-row items-center justify-center gap-2 px-2 text-sm text-zinc-500">
            {isArabic
              ? "سجّل الدخول لحفظ محادثاتك السابقة والعودة إليها."
              : "Login to save and revisit previous chats!"}
          </div>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  }

  if (isLoading) {
    return (
      <SidebarGroup>
        <div className="text-sidebar-foreground/50 px-2 py-1 text-xs">
          {isArabic ? "اليوم" : "Today"}
        </div>
        <SidebarGroupContent>
          <div className="flex flex-col">
            {[44, 32, 28, 64, 52].map((item) => (
              <div
                className="flex h-8 items-center gap-2 rounded-md px-2"
                key={item}
              >
                <div
                  className="bg-sidebar-accent-foreground/10 h-4 max-w-(--skeleton-width) flex-1 rounded-md"
                  style={
                    {
                      "--skeleton-width": `${item}%`,
                    } as React.CSSProperties
                  }
                />
              </div>
            ))}
          </div>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  }

  if (hasEmptyChatHistory) {
    return (
      <SidebarGroup>
        <SidebarGroupContent>
          <div className="flex w-full flex-row items-center justify-center gap-2 px-2 text-sm text-zinc-500">
            {isArabic
              ? "ستظهر محادثاتك هنا بعد أن تبدأ الدردشة."
              : "Your conversations will appear here once you start chatting!"}
          </div>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  }

  return (
    <>
      <SidebarGroup>
        <SidebarGroupLabel className="justify-between">
          <span>{isArabic ? "المحادثات الأخيرة" : "Recent conversations"}</span>
          <span className="text-sidebar-foreground/50 font-normal">
            {displayedChatCount.toLocaleString(isArabic ? "ar" : "en")}
          </span>
        </SidebarGroupLabel>
        <SidebarGroupContent>
          <div className="flex flex-col gap-2 px-2 pb-3">
            <label className="text-sm font-medium" htmlFor={searchInputId}>
              {isArabic
                ? "بحث في المحادثات المحمّلة"
                : "Search loaded conversations"}
            </label>
            <div className="flex items-center gap-1">
              <Input
                aria-describedby={searchHintId}
                autoComplete="off"
                className="min-w-0"
                dir="auto"
                id={searchInputId}
                maxLength={160}
                onChange={(event) =>
                  setSearch({ scope: searchScope, value: event.target.value })
                }
                placeholder={isArabic ? "عنوان المحادثة" : "Conversation title"}
                ref={searchInputRef}
                type="search"
                value={searchQuery}
              />
              {searchQuery.length > 0 && (
                <Button
                  className="min-h-11 shrink-0 px-2"
                  onClick={() => {
                    setSearch({ scope: searchScope, value: "" });
                    searchInputRef.current?.focus();
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {isArabic ? "مسح البحث" : "Clear search"}
                </Button>
              )}
            </div>
            <p
              className="text-sidebar-foreground/70 text-xs"
              id={searchHintId}
            >
              {isArabic
                ? "يبحث في عناوين المحادثات التي تم تحميلها فقط."
                : "Searches only the titles of currently loaded conversations."}
            </p>
            {isFiltering && (
              <p className="text-sidebar-foreground/70 text-sm" role="status">
                {matchingChats.length > 0
                  ? isArabic
                    ? `${matchingChats.length.toLocaleString("ar")} نتيجة من ${displayedChatCount.toLocaleString("ar")} محادثة محمّلة`
                    : `${matchingChats.length.toLocaleString("en")} matches in ${displayedChatCount.toLocaleString("en")} loaded conversations`
                  : isArabic
                    ? "لا توجد نتائج بين المحادثات المحمّلة."
                    : "No matches among loaded conversations."}
                {matchingChats.length === 0 && !hasReachedEnd && (
                  <span className="block">
                    {isArabic
                      ? "حمّل محادثات أقدم لتوسيع البحث."
                      : "Load older conversations to extend the search."}
                  </span>
                )}
              </p>
            )}
          </div>

          <SidebarMenu>
            {paginatedChatHistories &&
              (() => {
                const groupedChats = groupChatsByDate(matchingChats);

                return (
                  <div className="flex flex-col gap-6">
                    {groupedChats.today.length > 0 && (
                      <div>
                        <div className="text-sidebar-foreground/50 px-2 py-1 text-xs">
                          {isArabic ? "اليوم" : "Today"}
                        </div>
                        {groupedChats.today.map((chat) => (
                          <ChatItem
                            chat={chat}
                            isActive={chat.id === id}
                            isArabic={isArabic}
                            key={chat.id}
                            onDelete={(chatId) => {
                              setDeleteId(chatId);
                              setShowDeleteDialog(true);
                            }}
                            setOpenMobile={setOpenMobile}
                          />
                        ))}
                      </div>
                    )}

                    {groupedChats.yesterday.length > 0 && (
                      <div>
                        <div className="text-sidebar-foreground/50 px-2 py-1 text-xs">
                          {isArabic ? "أمس" : "Yesterday"}
                        </div>
                        {groupedChats.yesterday.map((chat) => (
                          <ChatItem
                            chat={chat}
                            isActive={chat.id === id}
                            isArabic={isArabic}
                            key={chat.id}
                            onDelete={(chatId) => {
                              setDeleteId(chatId);
                              setShowDeleteDialog(true);
                            }}
                            setOpenMobile={setOpenMobile}
                          />
                        ))}
                      </div>
                    )}

                    {groupedChats.lastWeek.length > 0 && (
                      <div>
                        <div className="text-sidebar-foreground/50 px-2 py-1 text-xs">
                          {isArabic ? "آخر ٧ أيام" : "Last 7 days"}
                        </div>
                        {groupedChats.lastWeek.map((chat) => (
                          <ChatItem
                            chat={chat}
                            isActive={chat.id === id}
                            isArabic={isArabic}
                            key={chat.id}
                            onDelete={(chatId) => {
                              setDeleteId(chatId);
                              setShowDeleteDialog(true);
                            }}
                            setOpenMobile={setOpenMobile}
                          />
                        ))}
                      </div>
                    )}

                    {groupedChats.lastMonth.length > 0 && (
                      <div>
                        <div className="text-sidebar-foreground/50 px-2 py-1 text-xs">
                          {isArabic ? "آخر ٣٠ يومًا" : "Last 30 days"}
                        </div>
                        {groupedChats.lastMonth.map((chat) => (
                          <ChatItem
                            chat={chat}
                            isActive={chat.id === id}
                            isArabic={isArabic}
                            key={chat.id}
                            onDelete={(chatId) => {
                              setDeleteId(chatId);
                              setShowDeleteDialog(true);
                            }}
                            setOpenMobile={setOpenMobile}
                          />
                        ))}
                      </div>
                    )}

                    {groupedChats.older.length > 0 && (
                      <div>
                        <div className="text-sidebar-foreground/50 px-2 py-1 text-xs">
                          {isArabic
                            ? "أقدم من الشهر الماضي"
                            : "Older than last month"}
                        </div>
                        {groupedChats.older.map((chat) => (
                          <ChatItem
                            chat={chat}
                            isActive={chat.id === id}
                            isArabic={isArabic}
                            key={chat.id}
                            onDelete={(chatId) => {
                              setDeleteId(chatId);
                              setShowDeleteDialog(true);
                            }}
                            setOpenMobile={setOpenMobile}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
          </SidebarMenu>

          {hasReachedEnd ? (
            <div className="mt-8 flex w-full flex-row items-center justify-center gap-2 px-2 text-sm text-zinc-500">
              {isArabic
                ? "وصلت إلى نهاية سجل المحادثات."
                : "You have reached the end of your chat history."}
            </div>
          ) : (
            <Button
              className="mt-3 w-full"
              disabled={isValidating}
              onClick={() => {
                setSize((size) => size + 1);
              }}
              size="sm"
              variant="ghost"
            >
              {isValidating ? (
                <span className="animate-spin">
                  <LoaderIcon />
                </span>
              ) : null}
              {isArabic ? "تحميل محادثات أقدم" : "Load older conversations"}
            </Button>
          )}
        </SidebarGroupContent>
      </SidebarGroup>

      <AlertDialog onOpenChange={setShowDeleteDialog} open={showDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isArabic ? "هل تريد حذف هذه المحادثة؟" : "Delete this chat?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {isArabic
                ? "لا يمكن التراجع عن هذا الإجراء. ستُحذف المحادثة نهائيًا من خوادمنا."
                : "This action cannot be undone. This will permanently delete your chat and remove it from our servers."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {isArabic ? "إلغاء" : "Cancel"}
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={handleDelete}
            >
              {isArabic ? "حذف المحادثة" : "Delete chat"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
