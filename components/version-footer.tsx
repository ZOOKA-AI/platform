"use client";

import { motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { useSWRConfig } from "swr";
import { useWindowSize } from "usehooks-ts";
import { useArtifact } from "@/hooks/use-artifact";
import {
  draftFromDocument,
  saveDocumentRevision,
} from "@/lib/artifacts/document-save";
import type { Document } from "@/lib/db/schema";
import { LoaderIcon } from "./icons";
import { Button } from "./ui/button";

interface VersionFooterProps {
  canRestore: boolean;
  handleVersionChange: (type: "next" | "prev" | "toggle" | "latest") => void;
  documents: Document[] | undefined;
  currentVersionIndex: number;
}

export const VersionFooter = ({
  canRestore,
  handleVersionChange,
  documents,
  currentVersionIndex,
}: VersionFooterProps) => {
  const { artifact } = useArtifact();

  const { width } = useWindowSize();
  const isMobile = width < 768;

  const { mutate } = useSWRConfig();
  const selected = documents?.[currentVersionIndex];
  const latest = documents?.at(-1);
  const [isMutating, setIsMutating] = useState(false);
  const [failed, setFailed] = useState(false);
  const lock = useRef(false);
  const active = useRef(selected);

  useEffect(() => {
    active.current = selected;
    return () => {
      active.current = undefined;
    };
  }, [selected]);

  if (
    !documents ||
    !selected ||
    !latest ||
    selected.id !== artifact.documentId
  ) {
    return null;
  }

  const restore = async () => {
    if (!canRestore || lock.current || selected === latest) {
      return;
    }
    lock.current = true;
    setIsMutating(true);
    setFailed(false);
    try {
      const { document, versions } = await saveDocumentRevision(
        draftFromDocument(selected)
      );
      // A matching old body alone would not prove that a new revision exists.
      if (
        versions.length <= documents.length ||
        new Date(document.createdAt).getTime() <=
          new Date(latest.createdAt).getTime() ||
        !documents.every(
          (prior, index) =>
            prior.id === versions[index]?.id &&
            new Date(prior.createdAt).getTime() ===
              new Date(versions[index].createdAt).getTime()
        )
      ) {
        throw new Error("document_restore_not_verified");
      }
      // Exit diff mode before publishing the longer history. Artifact hydrates
      // the newest index and editor draft when its SWR data changes.
      if (active.current === selected) {
        handleVersionChange("latest");
      }
      await mutate(`/api/document?id=${selected.id}`, versions, {
        revalidate: false,
      });
    } catch {
      setFailed(true);
    } finally {
      lock.current = false;
      setIsMutating(false);
    }
  };

  return (
    <motion.div
      animate={{ y: 0 }}
      className="bg-background absolute bottom-0 z-50 flex w-full flex-col justify-between gap-4 border-t p-4 lg:flex-row"
      exit={{ y: isMobile ? 200 : 77 }}
      initial={{ y: isMobile ? 200 : 77 }}
      transition={{ type: "spring", stiffness: 140, damping: 20 }}
    >
      <div>
        <div>You are viewing a previous version</div>
        <div className="text-muted-foreground text-sm">
          تُحفظ نسخة جديدة دون حذف السجل / Restore as a new revision
        </div>
        {failed && (
          <div className="text-destructive text-sm" role="alert">
            تعذّر تأكيد الاستعادة. راجع آخر نسخة محفوظة. / Restore not confirmed.
            Check the latest version.
          </div>
        )}
      </div>

      <div className="flex flex-row gap-4">
        <Button
          disabled={isMutating || !canRestore}
          onClick={restore}
          type="button"
        >
          <div>Restore this version</div>
          {isMutating && (
            <div className="animate-spin">
              <LoaderIcon />
            </div>
          )}
        </Button>
        <Button
          disabled={isMutating}
          onClick={() => {
            handleVersionChange("latest");
          }}
          type="button"
          variant="outline"
        >
          Back to latest version
        </Button>
      </div>
    </motion.div>
  );
};
