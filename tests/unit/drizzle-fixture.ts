// Drizzle's integration fixtures and migration parity tests must see every table,
// including newly declared tables, rather than a hand-maintained import list.
export * as schema from "@/lib/db/schema";
