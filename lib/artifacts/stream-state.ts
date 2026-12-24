import type { DataUIPart } from "ai";
import type { UIArtifact } from "@/components/artifact";
import type { CustomUIDataTypes } from "@/lib/types";

/** Document deltas never open or re-open the editor. Visibility belongs to the user. */
export function applyDocumentDelta(
  current: UIArtifact,
  delta: DataUIPart<CustomUIDataTypes>
): UIArtifact {
  if (
    current.error &&
    [
      "data-textDelta",
      "data-codeDelta",
      "data-sheetDelta",
      "data-imageDelta",
    ].includes(delta.type)
  ) {
    return current;
  }
  switch (delta.type) {
    case "data-id":
      return {
        ...current,
        documentId: delta.data,
        content: "",
        error: undefined,
        status: "streaming",
      };
    case "data-title":
      return { ...current, title: delta.data, status: "streaming" };
    case "data-kind":
      return { ...current, kind: delta.data, status: "streaming" };
    case "data-clear":
      return { ...current, content: "", error: undefined, status: "streaming" };
    case "data-textDelta":
      return {
        ...current,
        content: current.content + delta.data,
        status: "streaming",
      };
    case "data-codeDelta":
    case "data-sheetDelta":
    case "data-imageDelta":
      return { ...current, content: delta.data, status: "streaming" };
    case "data-document-error":
      return { ...current, error: delta.data, status: "idle" };
    case "data-finish":
      return {
        ...current,
        status: "idle",
        error:
          current.error ??
          (current.content.trim()
            ? undefined
            : "document_empty_or_interrupted"),
      };
    default:
      return current;
  }
}

export function hideDocument(current: UIArtifact): UIArtifact {
  return { ...current, isVisible: false };
}
