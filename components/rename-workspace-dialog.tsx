"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useBilling } from "@/components/billing-provider";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { copy } from "@/lib/copy";
import { WORKSPACE_NAME_MAX, WORKSPACE_NAME_MIN } from "@/lib/workspace-name";

export function RenameWorkspaceDialog({
  open,
  onOpenChange,
  currentName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentName: string;
}) {
  const { lang, organizationId } = useBilling();
  const t = copy[lang];
  const router = useRouter();
  const [draft, setDraft] = useState({ name: currentName, organizationId });
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!open) {
      setDraft({ name: currentName, organizationId });
    }
  }, [open, currentName, organizationId]);

  // A draft stays bound to the workspace it was opened for. A refresh or
  // workspace change cannot silently retarget the user's pending edit.
  const scopeMatches =
    draft.organizationId !== null && draft.organizationId === organizationId;
  const trimmed = draft.name.trim();
  const isValid =
    scopeMatches &&
    trimmed.length >= WORKSPACE_NAME_MIN &&
    trimmed.length <= WORKSPACE_NAME_MAX;
  const staleMessage =
    lang === "ar"
      ? "تغيرت مساحة العمل. أعد فتح نافذة التسمية للتأكيد."
      : "The workspace changed. Reopen the rename dialog to confirm.";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!isValid) {
      return;
    }
    setPending(true);
    try {
      const response = await fetch("/api/workspace", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          displayedOrganizationId: draft.organizationId,
        }),
      });
      if (response.status === 409) {
        toast({ type: "error", description: staleMessage });
        onOpenChange(false);
        router.refresh();
        return;
      }
      if (!response.ok) {
        throw new Error(t.renameFailed);
      }
      onOpenChange(false);
      router.refresh();
    } catch {
      toast({ type: "error", description: t.renameFailed });
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent dir={lang === "ar" ? "rtl" : "ltr"}>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t.renameTitle}</DialogTitle>
          </DialogHeader>
          <Input
            aria-label={t.renamePlaceholder}
            autoFocus
            maxLength={WORKSPACE_NAME_MAX}
            onChange={(event) =>
              setDraft((current) => ({ ...current, name: event.target.value }))
            }
            placeholder={t.renamePlaceholder}
            value={draft.name}
          />
          {!scopeMatches && (
            <p className="text-destructive text-sm" role="alert">
              {staleMessage}
            </p>
          )}
          <DialogFooter>
            <Button
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              {t.cancel}
            </Button>
            <Button disabled={!isValid || pending} type="submit">
              {t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
