"use client";

import { useEffect } from "react";
import { useSWRConfig } from "swr";
import { unstable_serialize } from "swr/infinite";
import { useArtifact } from "@/hooks/use-artifact";
import { applyDocumentDelta } from "@/lib/artifacts/stream-state";
import { artifactDefinitions } from "./artifact";
import { useDataStream } from "./data-stream-provider";
import { getChatHistoryPaginationKey } from "./sidebar-history";

export function DataStreamHandler() {
  const { dataStream, setDataStream } = useDataStream();
  const { mutate } = useSWRConfig();

  const { artifact, setArtifact, setMetadata } = useArtifact();

  useEffect(() => {
    if (!dataStream?.length) {
      return;
    }

    const newDeltas = dataStream.slice();
    setDataStream([]);

    let streamKind = artifact.kind;
    for (const delta of newDeltas) {
      if (delta.type === "data-kind") {
        streamKind = delta.data;
      }
      // Handle chat title updates
      if (delta.type === "data-chat-title") {
        mutate(unstable_serialize(getChatHistoryPaginationKey));
        continue;
      }
      const artifactDefinition = artifactDefinitions.find(
        (currentArtifactDefinition) =>
          currentArtifactDefinition.kind === streamKind
      );

      if (
        delta.type === "data-suggestion" &&
        artifactDefinition?.onStreamPart
      ) {
        artifactDefinition.onStreamPart({
          streamPart: delta,
          setArtifact,
          setMetadata,
        });
      }

      setArtifact((draftArtifact) => applyDocumentDelta(draftArtifact, delta));
    }
  }, [dataStream, setArtifact, setMetadata, artifact, setDataStream, mutate]);

  useEffect(() => {
    if (artifact.status !== "streaming") {
      return;
    }
    const id = artifact.documentId;
    const timer = setTimeout(() => {
      setArtifact((current) =>
        current.documentId === id && current.status === "streaming"
          ? { ...current, status: "idle", error: "document_stream_interrupted" }
          : current
      );
    }, 75_000);
    return () => clearTimeout(timer);
  }, [artifact.documentId, artifact.status, setArtifact]);

  return null;
}
