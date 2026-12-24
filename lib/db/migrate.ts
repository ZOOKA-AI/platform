import { config } from "dotenv";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { primaryDatabaseUrl } from "./connection-policy";
import { postgresTlsOptions } from "./tls-options.mjs";

config({
  path: ".env.local",
});

const runMigrate = async () => {
  const url = primaryDatabaseUrl();
  if (!url) {
    console.log("⏭️  POSTGRES_URL not defined, skipping migrations");
    process.exit(0);
  }

  const connection = postgres(url, {
    max: 1,
    prepare: false,
    ...postgresTlsOptions(url),
  });
  const db = drizzle(connection);

  console.log("⏳ Running migrations...");

  const start = Date.now();
  await migrate(db, { migrationsFolder: "./lib/db/migrations" });
  const end = Date.now();

  console.log("✅ Migrations completed in", end - start, "ms");
  process.exit(0);
};

runMigrate().catch((err) => {
  console.error("❌ Migration failed");
  console.error(err);
  process.exit(1);
});
