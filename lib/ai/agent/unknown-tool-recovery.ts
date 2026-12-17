import { NoSuchToolError } from "ai";

interface Step {
  toolCalls: ReadonlyArray<{ error?: unknown } | { toolName: string }>;
}

export function recoverUnknownTool(steps: readonly Step[]) {
  if (
    !steps.some(({ toolCalls }) =>
      toolCalls.some(
        (call) => "error" in call && NoSuchToolError.isInstance(call.error)
      )
    )
  ) {
    return undefined;
  }

  // Subsequent steps retain prior results, but cannot run or repeat any tool.
  return { activeTools: [], toolChoice: "none" as const };
}
