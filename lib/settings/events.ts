import { z } from "zod";

export const delivery = z.strictObject({
  id: z.string().uuid(),
  event: z.enum(["ping", "job.completed", "job.failed"]),
});

export function receipt(workspace: string, input: z.infer<typeof delivery>) {
  return {
    provider: "workspace-event",
    externalId: `${workspace}:${input.id.toLowerCase()}`,
    payload: { event: input.event },
    failClosed: true,
    throwOnError: true,
  };
}
