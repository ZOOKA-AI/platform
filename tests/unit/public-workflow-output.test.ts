import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { publicError } from "../../scripts/release/public-output.mjs";

// The repository is public: in GitHub Actions the production scripts print success or failure and
// counts only (owner decision 2026-12-12). These run the real scripts against the disposable
// database with GITHUB_ACTIONS=true and check that nothing named leaks.
const url = process.env.ZOOKA_TEST_PG_ADMIN;

function run(script: string, env: Record<string, string>) {
  const result = spawnSync(process.execPath, [script], {
    env: {
      PATH: process.env.PATH ?? "",
      DATABASE_URL: url ?? "",
      ...env,
    } as unknown as NodeJS.ProcessEnv,
    encoding: "utf8",
    timeout: 120_000,
  });
  return `${result.stdout}\n${result.stderr}`;
}

describe.skipIf(!url)(
  "production scripts in GitHub print no names or figures",
  () => {
    it("the migration plan prints the count only", () => {
      const local = run("scripts/release/migration-plan.mjs", {});
      const published = run("scripts/release/migration-plan.mjs", {
        GITHUB_ACTIONS: "true",
      });
      expect(published).toMatch(/^PENDING_FILES=\d+$/m);
      expect(published).not.toMatch(/\.sql|missing|public\.|_idx/);
      // Sanity: the local run does show the names the public one withholds.
      if (/PENDING_FILES=[1-9]/.test(local)) {
        expect(local).toMatch(/\.sql: missing /);
      }
    });

    it("the daily report prints only that it worked", () => {
      const published = run("scripts/release/daily-ops-report.mjs", {
        GITHUB_ACTIONS: "true",
      });
      expect(published.trim().split("\n").filter(Boolean)).toEqual([
        expect.stringMatching(
          /^REPORT_OK sections=\d+ unreadable=\d+\. Details: run the same script locally/
        ),
      ]);
    });
  }
);

describe("public errors", () => {
  it("reduce a database error to its SQLSTATE and drop the message", () => {
    expect(
      publicError(
        Object.assign(new Error('relation "SecretTable" does not exist'), {
          code: "42P01",
        })
      )
    ).toBe("SQLSTATE 42P01");
    expect(
      publicError(new Error("connect ENOTFOUND db.example.supabase.co"))
    ).not.toMatch(/supabase|ENOTFOUND/);
  });

  it("no workflow posts production output to an issue or the run summary verbatim", () => {
    const daily = readFileSync(
      ".github/workflows/daily-ops-report.yml",
      "utf8"
    );
    expect(daily).not.toMatch(/gh issue (comment|create)|issues: write/);
    expect(daily).not.toMatch(/cat report\.md/);
    const stage = readFileSync(
      ".github/workflows/migration-release-stage.yml",
      "utf8"
    );
    expect(stage).not.toMatch(/cat plan\.txt|plan\.trim\(\)/);
    const migrate = readFileSync(
      ".github/workflows/db-migrate-production.yml",
      "utf8"
    );
    expect(migrate).not.toMatch(/restore-drill\.mjs \| tee -a/);
  });
});

describe.skipIf(!url)("failure paths in GitHub stay generic", () => {
  it("a failing apply names neither the file nor the relation, and the FK preflight prints counts", () => {
    const apply = spawnSync(
      process.execPath,
      [
        "scripts/release/migration-plan.mjs",
        "--apply",
        "pending/0000_does_not_exist.sql",
      ],
      {
        env: {
          PATH: process.env.PATH ?? "",
          DATABASE_URL: url ?? "",
          GITHUB_ACTIONS: "true",
        } as unknown as NodeJS.ProcessEnv,
        encoding: "utf8",
        timeout: 120_000,
      }
    );
    expect(apply.status).not.toBe(0);
    expect(`${apply.stdout}${apply.stderr}`).not.toMatch(
      /0000_does_not_exist|\.sql/
    );

    const dir = "lib/db/migrations/pending";
    const name = "9999_public_output_probe_failing.sql";
    writeFileSync(`${dir}/${name}`, 'select * from "SecretTable";\n');
    try {
      const failing = spawnSync(
        process.execPath,
        ["scripts/release/migration-plan.mjs", "--apply", `pending/${name}`],
        {
          env: {
            PATH: process.env.PATH ?? "",
            DATABASE_URL: url ?? "",
            GITHUB_ACTIONS: "true",
          } as unknown as NodeJS.ProcessEnv,
          encoding: "utf8",
          timeout: 120_000,
        }
      );
      const out = `${failing.stdout}${failing.stderr}`;
      expect(failing.status).not.toBe(0);
      expect(out).toMatch(/SQLSTATE 42P01/);
      expect(out).not.toMatch(/SecretTable|9999_public_output_probe/);
    } finally {
      rmSync(`${dir}/${name}`, { force: true });
    }

    const preflight = spawnSync(
      process.execPath,
      ["scripts/release/migration-plan.mjs", "--preflight-fk-indexes"],
      {
        env: {
          PATH: process.env.PATH ?? "",
          DATABASE_URL: url ?? "",
          GITHUB_ACTIONS: "true",
        } as unknown as NodeJS.ProcessEnv,
        encoding: "utf8",
        timeout: 120_000,
      }
    );
    expect(`${preflight.stdout}${preflight.stderr}`).toMatch(
      /^FK preflight: /m
    );
    expect(`${preflight.stdout}${preflight.stderr}`).not.toMatch(
      /_idx|_fk|"[A-Z][A-Za-z]+"/
    );
  });

  it("an uncaught error never prints the connection string", () => {
    const leaked = "postgresql://user:p0w0rd@db.example.invalid:99999/x";
    const run = spawnSync(
      process.execPath,
      ["scripts/release/daily-ops-report.mjs"],
      {
        env: {
          PATH: process.env.PATH ?? "",
          DATABASE_URL: leaked,
          GITHUB_ACTIONS: "true",
        } as unknown as NodeJS.ProcessEnv,
        encoding: "utf8",
        timeout: 60_000,
      }
    );
    expect(run.status).not.toBe(0);
    expect(`${run.stdout}${run.stderr}`).not.toMatch(
      /p0w0rd|db\.example\.invalid|postgresql:\/\//
    );
    expect(run.stderr.trim()).toBe(
      "Failed: details withheld from the public log."
    );
  });
});
