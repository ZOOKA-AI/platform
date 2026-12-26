"use client";

import { Bell, CheckCheck, Mail, MailOpen, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { useBilling } from "@/components/billing-provider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  categories,
  type Inbox,
  type InboxSettings,
  inboxKey,
  markRead,
  parseSettings,
} from "@/lib/notifications/inbox";

const labels = {
  task: ["نتائج المهام", "Task results"],
  approval: ["الموافقات", "Approvals"],
  integration: ["مشاكل التكاملات الشخصية", "Personal integration issues"],
  completed: ["اكتملت المهمة", "Task completed"],
  failed: ["تعذّر إكمال المهمة", "Task failed"],
  pending: ["موافقة معلّقة", "Approval pending"],
  expired: ["انتهت صلاحية الربط", "Connection expired"],
  error: ["مشكلة في الاتصال", "Connection error"],
};

export function NotificationCenter({
  expanded = false,
}: {
  expanded?: boolean;
}) {
  const { lang, userId, organizationId, isGuest } = useBilling();
  if (isGuest || !organizationId || !userId) {
    return null;
  }
  const storage = inboxKey(userId, organizationId);
  return (
    <ScopedInbox
      ar={lang === "ar"}
      expanded={expanded}
      key={storage}
      organizationId={organizationId}
      storage={storage}
      userId={userId}
    />
  );
}
function ScopedInbox({
  storage,
  userId,
  organizationId,
  ar,
  expanded,
}: {
  storage: string;
  userId: string;
  organizationId: string;
  ar: boolean;
  expanded: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<InboxSettings>({
    read: [],
    muted: [],
  });
  const [temporary, setTemporary] = useState(false);
  const { data, error, mutate, isValidating } = useSWR(
    ["/api/notifications/inbox", userId, organizationId],
    async ([url, member, org]) => {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) {
        throw new Error("inbox");
      }
      const inbox: Inbox = await response.json();
      if (inbox.userId !== member || inbox.organizationId !== org) {
        throw new Error("workspace changed");
      }
      return inbox;
    },
    {
      refreshInterval: open ? 30_000 : 120_000,
      shouldRetryOnError: false,
      keepPreviousData: false,
    }
  );
  useEffect(() => {
    function load() {
      try {
        setSettings(parseSettings(localStorage.getItem(storage)));
      } catch {
        setTemporary(true);
      }
    }
    function sync(e: StorageEvent) {
      if (e.key === storage || e.key === null) {
        load();
      }
    }
    load();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storage]);

  function save(next: InboxSettings) {
    setSettings(next);
    try {
      localStorage.setItem(storage, JSON.stringify(next));
    } catch {
      setTemporary(true);
    }
  }
  const current = error ? null : data;
  const items = (current?.items ?? []).filter(
    (row) => !settings.muted.includes(row.category)
  );
  const unread = items.filter((row) => !settings.read.includes(row.id));
  const title = ar ? "مركز الإشعارات" : "Notification center";
  const i = ar ? 0 : 1;
  return (
    <Dialog
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          mutate();
        }
      }}
      open={open}
    >
      <DialogTrigger asChild>
        <button
          aria-label={title + (current ? ` (${unread.length})` : "")}
          className="relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl hover:bg-sky-400/15"
          title={title}
          type="button"
        >
          <Bell size={19} />
          {expanded && <span className="px-2">{title}</span>}
          {unread.length > 0 && (
            <span
              aria-hidden="true"
              className="absolute -end-0.5 top-0.5 rounded-full bg-blue-600 px-1.5 text-[11px] font-bold text-white"
            >
              {unread.length}
            </span>
          )}
        </button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[85dvh] max-w-[min(94vw,32rem)] overflow-y-auto"
        dir={ar ? "rtl" : "ltr"}
      >
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {ar
            ? "آخر ٤٠ إشعارًا لكل نوع. القراءة والتفضيلات محفوظة على هذا المتصفح لكل عضو ومساحة."
            : "Latest 40 per category. Read state and filters are saved for this member and workspace in this browser."}
        </DialogDescription>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            className="flex min-h-11 items-center gap-2 rounded-lg border px-3 disabled:opacity-50"
            disabled={!unread.length}
            onClick={() =>
              save(
                markRead(
                  settings,
                  items.map((row) => row.id)
                )
              )
            }
            type="button"
          >
            <CheckCheck size={16} />
            {ar ? "قراءة الكل" : "Mark all read"}
          </button>
          <button
            className="flex min-h-11 items-center gap-2 rounded-lg border px-3"
            disabled={isValidating}
            onClick={() => mutate()}
            type="button"
          >
            <RefreshCw size={15} />
            {ar ? "تحديث" : "Refresh"}
          </button>
        </div>
        {temporary && (
          <p role="alert">
            {ar
              ? "الحفظ مؤقت حتى تغلق الصفحة."
              : "Changes only last until this page closes."}
          </p>
        )}
        {error ? (
          <p role="alert">
            {ar
              ? "تعذّر تحميل الإشعارات. حدّث الصفحة لتأكيد المساحة."
              : "Inbox unavailable. Reload to confirm the workspace."}
          </p>
        ) : current ? (
          <>
            {current.unavailable.length > 0 && (
              <p role="alert">
                {ar ? "تعذّر تحميل " : "Could not load "}
                {current.unavailable.map((c) => labels[c][i]).join(" · ")}
              </p>
            )}
            {!items.length && !current.unavailable.length && (
              <p>
                {ar ? "لا توجد إشعارات ظاهرة." : "No visible notifications."}
              </p>
            )}
            <ul className="divide-y">
              {items.map((row) => {
                const read = settings.read.includes(row.id);
                const action = read
                  ? ar
                    ? "تعليم كغير مقروء"
                    : "Mark unread"
                  : ar
                    ? "تعليم كمقروء"
                    : "Mark read";
                return (
                  <li
                    className="flex items-center justify-between gap-2 py-3"
                    key={row.id}
                  >
                    <Link
                      className="min-w-0 grow text-sm"
                      href={
                        row.category === "integration"
                          ? "/settings/integrations"
                          : "/workspace/commander"
                      }
                      onClick={() => {
                        save(markRead(settings, [row.id]));
                        setOpen(false);
                      }}
                      prefetch={false}
                    >
                      <span
                        className={
                          read ? "text-muted-foreground" : "font-semibold"
                        }
                      >
                        {!read && (
                          <span className="me-2 inline-block size-2 rounded-full bg-sky-500" />
                        )}
                        {labels[row.state][i]}
                      </span>
                      <bdi className="block truncate">{row.title}</bdi>
                      {row.date && (
                        <time
                          className="text-muted-foreground text-xs"
                          dateTime={row.date}
                        >
                          {new Date(row.date).toLocaleString(
                            ar ? "ar-AE" : "en-GB"
                          )}
                        </time>
                      )}
                    </Link>
                    <button
                      aria-label={action}
                      className="hover:bg-muted grid size-11 shrink-0 place-items-center rounded-lg"
                      onClick={() => save(markRead(settings, [row.id], !read))}
                      title={action}
                      type="button"
                    >
                      {read ? <Mail size={17} /> : <MailOpen size={17} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p role="status">{ar ? "جارٍ التحميل…" : "Loading…"}</p>
        )}
        <fieldset className="rounded-xl border p-3 text-sm">
          <legend>
            {ar ? "الأنواع الظاهرة في الجرس" : "Show in the bell"}
          </legend>
          {categories.map((c) => (
            <label className="flex min-h-10 items-center gap-2" key={c}>
              <input
                checked={!settings.muted.includes(c)}
                onChange={(e) =>
                  save({
                    ...settings,
                    muted: e.target.checked
                      ? settings.muted.filter((item) => item !== c)
                      : [...settings.muted, c],
                  })
                }
                type="checkbox"
              />
              {labels[c][i]}
            </label>
          ))}
        </fieldset>
        <Link
          className="text-sm underline"
          href="/settings#notifications"
          onClick={() => setOpen(false)}
          prefetch={false}
        >
          {ar ? "إعدادات الإشعارات الفورية" : "Push notification settings"}
        </Link>
      </DialogContent>
    </Dialog>
  );
}
