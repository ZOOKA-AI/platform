"use server";

import { sql } from "drizzle-orm";
import { z } from "zod";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { withAccountSettings } from "@/lib/db/account-settings";

const shape = z.strictObject({
  name: z.string().trim().max(60),
  photo: z
    .string()
    .max(48_000)
    .regex(/^(?:data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*)?$/),
});

async function account(expected: string) {
  const ctx = await getWorkspaceContext();
  return ctx?.user.type === "regular" && ctx.user.id === expected
    ? ctx.user.id
    : null;
}

export async function loadProfile(expected: string) {
  try {
    const id = await account(expected);
    if (!id) {
      return null;
    }
    const [row] = await withAccountSettings(id, "profile", async (db) =>
      db.execute<{ name: string; photo: string }>(sql`
        SELECT display_name AS name, photo FROM public.account_profile WHERE user_id = ${id}
      `)
    );
    return shape.parse(row ?? { name: "", photo: "" });
  } catch {
    return null;
  }
}

export async function writeProfile(expected: string, value: unknown) {
  try {
    const id = await account(expected);
    if (!id) {
      return null;
    }
    const data = shape.parse(value);
    await withAccountSettings(id, "profile", async (db) => {
      if (!data.name && !data.photo) {
        await db.execute(
          sql`DELETE FROM public.account_profile WHERE user_id = ${id}`
        );
      } else {
        await db.execute(sql`
          INSERT INTO public.account_profile (user_id, display_name, photo)
          VALUES (${id}, ${data.name}, ${data.photo})
          ON CONFLICT (user_id) DO UPDATE SET
            display_name = excluded.display_name, photo = excluded.photo
        `);
      }
    });
    return data;
  } catch {
    return null;
  }
}
