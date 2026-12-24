/**
 * ZOOKA daily evolution cycle: stages 1–3 (collect, score, specify).
 *
 * Owner orders 9.0/10.0 and the 2026-12-04 sovereign order ask ZOOKA to improve itself every day
 * without an external chat session. This module is the deterministic core of that loop: it turns
 * the workspace's own operational evidence into at most one scored improvement candidate and a
 * written specification with acceptance tests.
 *
 * What it deliberately does not do yet (stages 4–5): build an implementation, review it, or release
 * it. Those stay NOT READY until they run natively with an independent reviewer; the report says so
 * in every run rather than implying a self-built feature.
 *
 * No model is called and no network is touched, so a run costs nothing against the shared budget and
 * cannot be steered by imported text: every candidate comes from rows this workspace already owns.
 */

export const EVOLUTION_TOOL = "daily_evolution_cycle";
export const EVOLUTION_TITLE_PREFIX = "ZOOKA Evolution";

/** The calendar day in Asia/Dubai (UTC+4, no DST): one cycle per workspace per day. */
export function dubaiDate(now: Date = new Date()): string {
  return new Date(now.getTime() + 4 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

export function evolutionTitle(date: string): string {
  return `${EVOLUTION_TITLE_PREFIX} — ${date}`;
}

/** One failure cluster observed in this workspace's own executions. */
export interface FailureSignal {
  tool: string;
  error: string;
  occurrences: number;
  lastSeen: Date;
  sampleTaskIds: string[];
}

/** A registered skill the platform cannot yet prove (readiness is computed, never declared). */
export interface ReadinessSignal {
  skill: string;
  reason: string;
}

export interface Candidate {
  kind: "repair" | "readiness";
  key: string;
  title: string;
  /** Higher is more valuable. Bounded 0–100 so runs are comparable day to day. */
  score: number;
  benefit: number;
  cost: number;
  risk: number;
  evidence: string[];
}

const RISKY =
  /secret|token|credential|payment|billing|stripe|delete|drop|auth/i;

function clamp(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Scores candidates.
 *
 * Benefit grows with how often a failure recurs and how recent it is. Cost and risk are penalties:
 * anything touching money, credentials or deletion is scored down, because a daily automatic loop
 * must not pick those without a human. A candidate below the floor is dropped, and an empty result
 * is a valid outcome: the cycle records "no useful candidate today" instead of inventing work.
 */
export function scoreCandidates(
  failures: FailureSignal[],
  readiness: ReadinessSignal[],
  now: Date = new Date(),
  floor = 20
): Candidate[] {
  const candidates: Candidate[] = [];

  for (const failure of failures) {
    const ageDays = Math.max(
      0,
      (now.getTime() - failure.lastSeen.getTime()) / 86_400_000
    );
    const benefit = clamp(
      Math.min(failure.occurrences, 20) * 4 + Math.max(0, 20 - ageDays * 3)
    );
    const risk = RISKY.test(`${failure.tool} ${failure.error}`) ? 60 : 15;
    const cost = 20;
    const score = clamp(benefit - risk * 0.5 - cost * 0.25);
    candidates.push({
      kind: "repair",
      key: `repair:${failure.tool}:${failure.error}`,
      title: `Repair recurring \`${failure.error}\` in \`${failure.tool}\``,
      score,
      benefit,
      cost,
      risk,
      evidence: failure.sampleTaskIds.map((id) => `task ${id}`),
    });
  }

  for (const item of readiness) {
    const risk = RISKY.test(item.skill) ? 60 : 20;
    const benefit = 35;
    const cost = 30;
    candidates.push({
      kind: "readiness",
      key: `readiness:${item.skill}`,
      title: `Prove readiness of skill \`${item.skill}\``,
      score: clamp(benefit - risk * 0.5 - cost * 0.25),
      benefit,
      cost,
      risk,
      evidence: [item.reason],
    });
  }

  return candidates
    .filter((candidate) => candidate.score >= floor)
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
}

/** Markdown specification with acceptance tests for the chosen candidate. */
export function renderSpec(input: {
  date: string;
  candidate: Candidate | null;
  considered: number;
  agentId: string;
  taskId?: string | null;
}): string {
  const { date, candidate } = input;
  const lines: string[] = [`# ${evolutionTitle(date)}`, ""];
  lines.push(`- **Cycle date (Asia/Dubai):** ${date}`);
  lines.push(`- **Candidates considered:** ${input.considered}`);
  lines.push(
    "- **Sources:** this workspace's own failed executions and computed skill readiness. No external text was read."
  );
  lines.push("- **Cost of this run:** 0 USD (no model, no network).");
  lines.push("");

  if (candidate) {
    lines.push(
      "## Selected improvement",
      "",
      `**${candidate.title}**`,
      "",
      `- Score ${candidate.score}/100 (benefit ${candidate.benefit}, cost ${candidate.cost}, risk ${candidate.risk})`,
      `- Kind: ${candidate.kind}`,
      "",
      "## Evidence",
      "",
      ...(candidate.evidence.length
        ? candidate.evidence.map((item) => `- ${item}`)
        : ["- (none recorded)"]),
      "",
      "## Acceptance tests",
      "",
      ...(candidate.kind === "repair"
        ? [
            "1. A regression test reproduces the recorded error before the fix and passes after it.",
            "2. The same tool runs once on the deployed worker and completes without the error.",
            "3. No new runtime-error cluster appears in the 24 hours after release.",
          ]
        : [
            "1. A real run of the skill completes on the deployed worker with stored evidence.",
            "2. The skill's computed readiness changes to READY only after that run.",
            "3. A run in another workspace cannot read or reuse this evidence.",
          ]),
      "",
      "## Not done by this cycle",
      "",
      "- Implementation, independent review and release (stages 4–5) are NOT READY in the native loop. They are assigned through the registry and need a separate reviewer."
    );
  } else {
    lines.push(
      "## Outcome",
      "",
      "No candidate reached the value floor today. Nothing is proposed; the next cycle runs tomorrow."
    );
  }

  lines.push(
    "",
    "---",
    "",
    `Produced by \`${EVOLUTION_TOOL}\`. Agent ${input.agentId}${input.taskId ? `, task ${input.taskId}` : ""}.`,
    ""
  );
  return lines.join("\n");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Workspaces enrolled in the daily cycle (owner-controlled env, never request input). */
export function evolutionWorkspaces(
  raw = process.env.EVOLUTION_ORG_IDS
): string[] {
  return [
    ...new Set(
      (raw ?? "")
        .split(",")
        .map((value) => value.trim().toLowerCase())
        .filter((value) => UUID.test(value))
    ),
  ];
}

export function evolutionTaskTitle(date: string): string {
  return `ZOOKA daily evolution ${date}`;
}
