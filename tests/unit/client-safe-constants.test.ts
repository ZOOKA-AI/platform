import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// lib/constants is imported by client components (e.g. SidebarUserNav). Anything it
// pulls in ships to the browser and runs at module load, so it must stay free of
// server modules. Regression: a node:crypto call here crashed every signed-in page.
describe("lib/constants stays safe for the browser", () => {
  const source = readFileSync("lib/constants.ts", "utf8");

  test("imports nothing from the database, auth or node built-ins", () => {
    expect(source).not.toMatch(
      /from\s+["'](\.\/db|@\/lib\/db|node:|crypto|bcrypt)/
    );
  });

  test("computes nothing at load time beyond plain values", () => {
    expect(source).not.toMatch(/generateDummyPassword|randomBytes|hashSync/);
  });

  test("the dummy password lives in a server-only module", () => {
    const server = readFileSync("lib/auth/dummy-password.ts", "utf8");
    expect(server).toMatch(/^import "server-only";/);
    expect(server).toMatch(/export const DUMMY_PASSWORD/);
  });
});
