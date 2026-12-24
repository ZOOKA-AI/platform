import { expect, test } from "vitest";
import { isFounderAgentPrincipal } from "@/lib/auth/platform-role-policy";

const userId = "42707bf4-c7a3-4e15-9a30-96816194b7c1";
const organizationId = "7dd01146-3c30-42ea-a9f4-bef9550230de";
const anotherId = "bc01f1f6-ce13-4cd5-a2f6-fd90dae8db69";
const founder = {
  userId,
  organizationId,
  workspaceRole: "owner",
  platformRole: "super_admin",
} as const;

test("founder mode requires the bound user and workspace and both roles", () => {
  expect(isFounderAgentPrincipal(founder, userId, organizationId)).toBe(true);
  expect(
    isFounderAgentPrincipal(
      { ...founder, userId: anotherId },
      userId,
      organizationId
    )
  ).toBe(false);
  expect(
    isFounderAgentPrincipal(
      { ...founder, organizationId: anotherId },
      userId,
      organizationId
    )
  ).toBe(false);
  expect(
    isFounderAgentPrincipal(
      { ...founder, platformRole: null },
      userId,
      organizationId
    )
  ).toBe(false);
  expect(
    isFounderAgentPrincipal(
      { ...founder, workspaceRole: "member" },
      userId,
      organizationId
    )
  ).toBe(false);
  expect(isFounderAgentPrincipal(founder, undefined, organizationId)).toBe(
    false
  );
});
