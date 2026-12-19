"use server";

import { manageFactor } from "@/lib/auth/password-factor";
import { getWorkspaceContext } from "@/lib/auth/workspace";

export async function changeFactor(
  op: string,
  password: string,
  code: string,
  proof: string
) {
  try {
    const ctx = await getWorkspaceContext();
    if (!ctx || ctx.user.type !== "regular") {
      return null;
    }
    if (![op, password, code, proof].every((x) => typeof x === "string")) {
      return null;
    }
    return await manageFactor(ctx.user.id, op, password, code.trim(), proof);
  } catch {
    return null;
  }
}
