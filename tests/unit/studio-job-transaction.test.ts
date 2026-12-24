import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db/queries", () => ({
  db: new Proxy(
    {},
    {
      get(_target, property) {
        const db = holder.db as Record<PropertyKey, unknown>;
        const value = Reflect.get(db, property, db);
        return typeof value === "function" ? value.bind(db) : value;
      },
    }
  ),
}));

import { StudioError } from "@/lib/studio/errors";
import { recordStudioFailure } from "@/lib/studio/job-diagnostics";

it("isolates failed diagnostic writes in a savepoint inside a tenant transaction", async () => {
  const client = new PGlite();
  try {
    await client.exec(`
      CREATE TABLE "MediaJob" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organizationId" uuid NOT NULL,
        "actionType" varchar(16) NOT NULL,
        prompt text NOT NULL,
        status varchar NOT NULL,
        "assetUrl" text,
        error text,
        "createdAt" timestamp NOT NULL DEFAULT now(),
        "updatedAt" timestamp NOT NULL DEFAULT now()
      )
    `);
    const db = drizzle(client);
    await db.transaction(async (tx) => {
      holder.db = tx;
      expect(
        await recordStudioFailure(
          "invalid-uuid",
          "studio_edit",
          new StudioError("ffmpeg_failed")
        )
      ).toBeUndefined();
      const id = await recordStudioFailure(
        "11111111-1111-4111-8111-111111111111",
        "studio_edit",
        new StudioError("ffmpeg_failed")
      );
      expect(id).toBeTruthy();
      const result = await tx.execute(
        sql`select count(*)::int as count from "MediaJob"`
      );
      expect(result.rows[0]).toMatchObject({ count: 1 });
    });
  } finally {
    await client.close();
  }
});
