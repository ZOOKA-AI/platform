import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, test } from "vitest";

/**
 * A guard against the regression that mattered most here.
 *
 * The tenant layer existed and was tested, and no route used it: the Commander
 * ran on the shared connection while the policies protected nothing. This test
 * fails if a Commander route stops being wrapped, or if a new one is added
 * without the wrapper, which is the only way that hole cannot come back quietly.
 *
 * It reads the routes as text on purpose: the property being asserted is
 * structural (every handler goes through the wrapper), and a behavioural test
 * cannot see a route that was never written.
 */

const ROOT = "app/api/agents";
const METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE"];

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...routeFiles(full));
    } else if (entry.name === "route.ts") {
      out.push(full);
    }
  }
  return out;
}

describe("every Commander route runs inside the tenant scope", () => {
  const files = routeFiles(ROOT);

  /**
   * Routes that legitimately run outside a tenant scope because their whole job
   * is to choose work across workspaces before handing each task to that
   * workspace's own transaction. They are not exempt from security: each must
   * authenticate with its own machine token and must delegate tenant work to the
   * scheduler, which enters a tenant scope per task.
   */
  const PLATFORM_ROUTES: Record<string, { token: string; delegate: RegExp }> = {
    "scheduler/route.ts": {
      token: "SCHEDULER_TOKEN",
      delegate: /runScheduler/,
    },
    // The worker enters short DB phases using the server-persisted task actor;
    // wrapping provider I/O in the agent-key tenant transaction would defeat it.
    "worker/route.ts": {
      token: "authenticateAgent",
      delegate: /runTask/,
    },
    "queue/run/route.ts": {
      token: "resolveCaller",
      delegate: /runScheduler/,
    },
  };

  test("there are routes to check", () => {
    assert.ok(
      files.length >= 12,
      `expected the Commander routes, found ${files.length}`
    );
  });

  for (const file of files) {
    const route = relative(ROOT, file).split(sep).join("/");
    const platformRoute = PLATFORM_ROUTES[route];

    test(route, () => {
      const source = readFileSync(file, "utf8");

      if (file === join(ROOT, "worker/route.ts")) {
        // The worker must commit its tenant claim before tool I/O and re-enter for reporting.
        assert.match(source, /export const POST = POSTHandler;/);
        assert.match(
          source,
          /const agent = await authenticateAgent\(request\);/
        );
        assert.match(source, /const agent = await authorize\(request\);/);
        assert.match(
          source,
          /const step = admittedStep\(agent.organizationId\);/
        );
        assert.match(
          source,
          /step\(\(\) => workerCandidates\(agent, tool, requestedId\)\)/
        );
        assert.match(
          source,
          /const actorStep = admittedStep\(\s*agent\.organizationId,\s*candidate\.actorUserId\s*\);/
        );
        assert.match(
          source,
          /runTask\(agent, \{[^}]*step: actorStep,\s*admission: \(\) => admitWorkspaceRun\(agent.organizationId\)/
        );
        assert.match(
          source,
          /actorStep\(\(\) =>\s+executionReport\(agent\.organizationId, taskId\)\s*\)/
        );
        assert.deepEqual(
          source.match(
            /export (?:const|async function) (?:GET|POST|PUT|PATCH|DELETE)\b/g
          ),
          ["export const POST"]
        );
        return;
      }
      if (platformRoute) {
        // A platform route must authenticate itself and delegate per-tenant work.
        assert.match(source, new RegExp(platformRoute.token));
        assert.match(source, platformRoute.delegate);
        return;
      }

      assert.match(
        source,
        /import \{ withCommanderTenant \} from "@\/lib\/agents\/commander-scope";/,
        "the route must import the tenant wrapper"
      );

      // Every HTTP method this file exports must go through the wrapper. The
      // original handler is renamed, so a handler that is exported directly
      // would bypass the scope silently.
      for (const method of METHODS) {
        const exportedDirectly = new RegExp(
          `export async function ${method}\\s*\\(`
        ).test(source);
        assert.equal(
          exportedDirectly,
          false,
          `${method} must not be exported unwrapped: export it through withCommanderTenant`
        );

        const wrapped = new RegExp(
          `export const ${method} = withCommanderTenant\\(${method}Handler\\)`
        ).test(source);
        const present = new RegExp(`async function ${method}Handler\\(`).test(
          source
        );
        if (present) {
          assert.equal(
            wrapped,
            true,
            `${method}Handler exists but is not exported through the wrapper`
          );
        }
      }
    });
  }
});
