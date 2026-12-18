import {
  simulateReadableStream,
  stepCountIs,
  streamText,
  type ToolSet,
  tool,
} from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { progressGuard } from "@/lib/ai/agent/progress-guard";
import { createExecutionLedger } from "@/lib/ai/execution-ledger";
import { documentReceiptFilter } from "@/lib/ai/stream/document-receipt";
import { toolExclusions, userToolContext } from "@/lib/ai/tools/exclusions";
import type { ChatMessage } from "@/lib/types";

const drafts = ["createDocument", "updateDocument", "readDocument"];
const drive = [
  "listGoogleDriveFiles",
  "searchGoogleDrive",
  "readGoogleDriveFile",
];
const others = [
  "searchGmail",
  "getGmailAccount",
  "listGitHubRepos",
  "testConnectorConnection",
];
const registry = [...drafts, ...drive, ...others];

it.each([
  "أنشئ مستندًا واحدًا ولا تستخدم Google Drive ولا تنشئ مستندًا بديلًا",
  "لا تكتب في Google Drive",
  "Create a document. Don’t create another document or use Google Drive.",
  "من غير استخدام جوجل درايف",
  "بِدُون درايف",
  "ما تستخدمش GDrive",
  "لا تَستَخدم أداة google_drive",
  "Do not use Google Drive for this.",
  "Don’t use Google-Drive",
  "Write it without using Drive.",
])("keeps local drafts while excluding Drive: %s", (request) => {
  const policy = toolExclusions(request, registry);
  expect(policy.available).toEqual([...drafts, ...others]);
  expect(policy.instruction).toContain("google_drive");
  expect(policy.instruction).not.toContain(request);
  expect(policy.excluded("readGoogleDriveFile", { providerId: "gmail" })).toBe(
    true
  );
});

it.each([
  "افتح جوجل درايف ولا تنشئ مستندًا بديلا",
  "بدون مرفقات، استخدم Google Drive",
  "Do not use a template. Read Google Drive.",
  "Search Google Drive without editing the files.",
  "Use Google Drive and GitHub",
])("does not turn an unrelated negative phrase into a ban: %s", (request) => {
  const policy = toolExclusions(request, registry);
  expect(policy.available).toEqual(registry);
  expect(policy.instruction).toBe("");
});

it("handles multiple providers and exact tool names independently", () => {
  const policy = toolExclusions(
    "لا تستخدم جوجل درايف أو جيميل. Don't use listGitHubRepos",
    registry
  );
  expect(policy.available).toEqual([...drafts, "testConnectorConnection"]);
  expect(toolExclusions("avoid searchGmail", registry).available).toContain(
    "getGmailAccount"
  );
  expect(
    toolExclusions("avoid Google Drive and GitHub", registry).available
  ).toContain("searchGmail");
});

it("carries the user's exclusion through approval and a bare continuation without renewing create intent", () => {
  const message = (role: string, text: string) => ({
    role,
    parts: [{ type: "text", text }],
  });
  const request = "أنشئ مستندًا بدون جوجل درايف";
  const history = [
    message("user", request),
    message("assistant", "Use Drive. Never use Gmail."),
  ];
  expect(userToolContext(history)).toEqual({
    turnText: request,
    exclusionText: request,
  });
  const resumed = [
    ...history,
    message("user", "كمّل"),
    message("user", "continue"),
  ];
  expect(userToolContext(resumed)).toEqual({
    turnText: "continue",
    exclusionText: request,
  });
  expect(
    userToolContext([...resumed, message("user", "Use Drive")]).exclusionText
  ).toBe("Use Drive");
});

it("checks direct Drive links and refuses runners unable to inherit exclusions", () => {
  const policy = toolExclusions("بدون Google Drive", registry);
  for (const url of [
    "https://drive.google.com/file/x",
    "https://docs.google.com/document/d/y",
    "https://www.googleapis.com/drive/v3/files",
  ]) {
    expect(policy.excluded("readUrl", { url })).toBe(true);
    expect(policy.excluded("browserNavigate", { url })).toBe(true);
  }
  expect(
    policy.excluded("readUrl", { url: "https://drive.google.com.example.org/" })
  ).toBe(false);
  expect(policy.excluded("createExecutionTask")).toBe(true);
  expect(policy.excluded("runN8nWorkflow")).toBe(true);
  expect(
    policy.excluded("runCode", { allowedDomains: ["drive.google.com"] })
  ).toBe(true);
  expect(policy.excluded("runCode", { allowedDomains: [] })).toBe(false);
});

it("blocks dynamic aliases before approval and dispatch, even on an otherwise permitted step", async () => {
  const execute = vi.fn(async () => ({ ok: true }));
  const approve = vi.fn(async () => true);
  const ledger = createExecutionLedger({
    log: vi.fn(),
    enforceStepToolScope: true,
  });
  const policy = toolExclusions("Do not use Google Drive", registry);
  const definition = tool({
    inputSchema: z.object({ providerId: z.string() }),
    needsApproval: approve,
    execute,
  });
  const tools: ToolSet = ledger.wrapTools(
    {
      testConnectorConnection: definition,
      verifyIntegration: definition,
      runConnectorRead: definition,
      describeConnector: definition,
    },
    policy.excluded
  );
  const options = {
    messages: [],
    toolCallId: "fixture",
    experimental_context: new Set(Object.keys(tools)),
  };
  for (const guarded of Object.values(tools)) {
    if (typeof guarded.needsApproval !== "function" || !guarded.execute) {
      throw new Error("Expected guarded callback and approval");
    }
    for (const providerId of [
      "drive",
      "جوجل درايف",
      "GOOGLE_DRIVE",
      "google.drive",
      "gdrive",
    ]) {
      expect(await guarded.needsApproval({ providerId }, options)).toBe(false);
      expect(await guarded.execute({ providerId }, options)).toMatchObject({
        code: "tool_excluded_by_user",
      });
    }
  }
  expect(ledger.entries()).toHaveLength(20);
  for (const entry of ledger.entries()) {
    expect(entry).toMatchObject({
      status: "BLOCKED",
      attempts: 0,
      approved: false,
    });
  }
  expect(approve).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  await tools.testConnectorConnection.execute?.(
    { providerId: "github" },
    options
  );
  expect(execute).toHaveBeenCalledOnce();
});

it("hides Drive from the SDK and blocks an invented call while preserving private document reads", async () => {
  const execute = vi.fn(async () => ({ ok: true }));
  const local = vi.fn(async () => ({ content: "private document body" }));
  const log = vi.fn();
  const ledger = createExecutionLedger({ log, enforceStepToolScope: true });
  const registryTools = {
    searchGoogleDrive: tool({ inputSchema: z.object({}), execute }),
    readDocument: tool({ inputSchema: z.object({}), execute: local }),
  };
  const prompt = "اقرأ المستند بدون جوجل درايف";
  const policy = toolExclusions(prompt, Object.keys(registryTools));
  const model = new MockLanguageModelV3({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          {
            type: "tool-call",
            toolName: "searchGoogleDrive",
            toolCallId: "blocked",
            input: "{}",
          },
          {
            type: "tool-call",
            toolName: "readDocument",
            toolCallId: "permitted",
            input: "{}",
          },
          {
            type: "finish",
            finishReason: { unified: "tool-calls", raw: undefined },
            usage: {
              inputTokens: {
                total: 1,
                noCache: 1,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          },
        ],
      }),
    }),
  });
  const tools: ToolSet = ledger.wrapTools(registryTools, policy.excluded);
  await streamText({
    model,
    prompt,
    tools,
    experimental_activeTools: policy.available,
    experimental_context: new Set(policy.available),
  }).consumeStream();
  expect(model.doStreamCalls[0].tools?.map(({ name }) => name)).toEqual([
    "readDocument",
  ]);
  expect(execute).not.toHaveBeenCalled();
  expect(local).toHaveBeenCalledOnce();
  expect(ledger.entries()).toContainEqual(
    expect.objectContaining({
      tool: "searchGoogleDrive",
      attempts: 0,
      errorCode: "tool_excluded_by_user",
    })
  );
  expect(JSON.stringify([log.mock.calls, ledger.entries()])).not.toContain(
    "private document body"
  );
});

it.each([
  {
    existing: false,
    prompt:
      "أنشئ مستندًا خاصًا واحدًا ثم عدله واقرأه. لا تنشئ مستندًا بديلًا ولا تستخدم Google Drive",
  },
  { existing: false, prompt: "أنشئ مستندًا خاصًا ثم عدّله واقرأه." },
  {
    existing: true,
    prompt: "عدّل المستند الخاص ثم اقرأه، ولا تنشئ مستندًا بديلًا.",
  },
  {
    existing: true,
    prompt: "Update the existing private document and read it.",
  },
])(
  "keeps the SDK on the same private draft: $prompt",
  async ({ existing, prompt }) => {
    const calls = [
      "showTaskProgress",
      ...(existing ? drafts.slice(1) : drafts),
    ];
    const store = new Map<string, string>(
      existing ? [["one", "original"]] : []
    );
    const registryTools = {
      showTaskProgress: tool({
        inputSchema: z.object({}),
        execute: async () => ({ steps: [{ status: "pending" }] }),
      }),
      createDocument: tool({
        inputSchema: z.object({}),
        execute: async () => {
          store.set("one", "first");
          return { id: "one", persisted: true };
        },
      }),
      updateDocument: tool({
        inputSchema: z.object({ id: z.literal("one") }),
        execute: async ({ id }) => {
          store.set(id, "second");
          return { id, persisted: true };
        },
      }),
      readDocument: tool({
        inputSchema: z.object({ id: z.literal("one") }),
        execute: async ({ id }) => ({ content: store.get(id) }),
      }),
      searchGoogleDrive: tool({
        inputSchema: z.object({}),
        execute: async () => ({ error: "Unexpected Drive call" }),
      }),
    };
    const policy = toolExclusions(prompt, Object.keys(registryTools));
    const ledger = createExecutionLedger({
      log: vi.fn(),
      enforceStepToolScope: true,
    });
    const tools: ToolSet = ledger.wrapTools(registryTools, policy.excluded);
    let index = 0;
    const model = new MockLanguageModelV3({
      doStream: async () => {
        const toolName = calls[index++];
        const usage = {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        };
        if (!toolName) {
          return {
            stream: simulateReadableStream({
              chunks: [
                {
                  type: "finish",
                  finishReason: { unified: "stop", raw: undefined },
                  usage,
                },
              ],
            }),
          };
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: "tool-call",
                toolName,
                toolCallId: `call-${index}`,
                input: ["updateDocument", "readDocument"].includes(toolName)
                  ? '{"id":"one"}'
                  : "{}",
              },
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: undefined },
                usage,
              },
            ],
          }),
        };
      },
    });
    const result = streamText({
      model,
      prompt,
      tools,
      stopWhen: stepCountIs(6),
      prepareStep: ({ steps }) => {
        const guard = progressGuard(steps, policy.available, prompt);
        const activeTools = guard?.activeTools ?? policy.available;
        return {
          ...guard,
          activeTools,
          experimental_context: new Set(activeTools),
        };
      },
    });
    const receipt = documentReceiptFilter();
    const visible: ReturnType<typeof receipt>[] = [];
    for await (const chunk of result.toUIMessageStream<ChatMessage>()) {
      visible.push(receipt(chunk));
    }
    expect(JSON.stringify(visible)).not.toContain("second");
    expect(visible).toContainEqual(
      expect.objectContaining({
        type: "tool-output-available",
        toolCallId: `call-${calls.length}`,
        output: expect.objectContaining({ executionId: expect.any(String) }),
      })
    );
    const offered = model.doStreamCalls.map(
      (step) => step.tools?.map(({ name }) => name) ?? []
    );
    expect(offered).toEqual([
      calls,
      calls,
      ...(existing ? [] : [["updateDocument"]]),
      ["readDocument"],
      [],
    ]);
    expect(ledger.entries().map(({ tool, status }) => [tool, status])).toEqual(
      calls.map((name) => [name, "SUCCESS"])
    );
    expect(
      (await result.steps)[calls.length - 1].toolResults[0].output
    ).toMatchObject({
      content: "second",
    });
    expect(store.size).toBe(1);
  }
);

it("prevents a second creation or edit on a bare client continuation", () => {
  const request = "أنشئ مستندًا واحدًا ثم عدّله بدون Google Drive";
  const { turnText, exclusionText } = userToolContext(
    [request, "كمّل"].map((text) => ({
      role: "user",
      parts: [{ type: "text", text }],
    }))
  );
  const policy = toolExclusions(
    exclusionText,
    registry,
    turnText !== exclusionText
  );
  expect(policy.available).toEqual(["readDocument", ...others]);
});

it.each([
  "أنشئ مستندًا خاصًا واحدًا ثم عدّله واقرأه. لا تنشئ مستندًا بديلًا",
  "Create one private document, edit it and read it.",
  "Create one local document, then read it.",
  "Create a private document and edit it.",
  "Create a local document.",
  "أنشئ مستندًا خاصًا ثم عدّله واقرأه",
])("keeps an explicitly private draft inside Zooka: %s", (text) => {
  const policy = toolExclusions(text, [
    ...registry,
    "saveMemory",
    "exportDocument",
    "sendGmailMessage",
    "postToX",
    "runCode",
    "createExecutionTask",
    "showTaskProgress",
  ]);
  expect(policy.available).toEqual([...drafts, "showTaskProgress"]);
  expect(
    policy.excluded("testConnectorConnection", { providerId: "google_drive" })
  ).toBe(true);
});

it("removes the document read body only from its own UI receipt", () => {
  const receipt = documentReceiptFilter();
  receipt({
    type: "tool-input-available",
    toolName: "readDocument",
    toolCallId: "one",
    input: {},
  });
  const privateChunk = {
    type: "tool-output-available" as const,
    toolCallId: "one",
    output: { content: "private", truncated: true, executionId: "proof" },
  };
  const other = { ...privateChunk, toolCallId: "two" };
  expect(receipt(other)).toBe(other);
  expect(receipt(privateChunk)).toEqual({
    ...privateChunk,
    output: { truncated: true, executionId: "proof" },
  });
  expect(privateChunk.output.content).toBe("private");
  expect(documentReceiptFilter()(privateChunk)).toBe(privateChunk);
});

it.each(["Do not use Google Drive", "بدون جيميل", "without GitHub"])(
  "prevents incidental token refresh on aggregate live status reads: %s",
  (request) => {
    const policy = toolExclusions(request, [
      "listIntegrationCatalog",
      "readIntegrationHealth",
      "listConnectorMatrix",
    ]);
    expect(policy.available).toEqual(["listConnectorMatrix"]);
    expect(policy.excluded("readIntegrationHealth", {})).toBe(true);
    expect(policy.excluded("listIntegrationCatalog", {})).toBe(true);
  }
);

const twoSourceRequest =
  "اقرأ ملف vercel.json وافحص طلب الدمج #587 من GitHub ZOOKA-AI/platform ثم أنشئ مستندًا خاصًا واحدًا ثم عدله بعد موافقتي واقرأه. لا تستخدم Google Drive.";
const repo = { owner: "ZOOKA-AI", repo: "platform" };
const fileName = "readGitHubFile";
const pullName = "inspectGitHubPullRequest";
const fileInput = { ...repo, path: "vercel.json" };
const pullInput = { ...repo, number: 587 };
const inputs = [fileName, pullName];
const privateTools = [
  ...registry,
  ...inputs,
  "readUrl",
  "sendGmailMessage",
  "commitGitHubFile",
  "runConnectorRead",
  "showTaskProgress",
];

it("opens only explicit source reads for a private document, without honoring model-selected substitutions", () => {
  const policy = toolExclusions(twoSourceRequest, privateTools);
  expect(policy.requiresSourceReads).toBe(true);
  expect(policy.available).toEqual([...drafts, ...inputs, "showTaskProgress"]);
  expect(policy.excluded(fileName, fileInput)).toBe(false);
  expect(policy.excluded(pullName, pullInput)).toBe(false);
  for (const input of [
    { ...fileInput, ref: "different" },
    { ...fileInput, path: "README.md" },
    { ...fileInput, repo: "other" },
    { ...fileInput, owner: "other" },
    { path: "vercel.json" },
  ]) {
    expect(policy.excluded(fileName, input)).toBe(true);
  }
  expect(policy.excluded(pullName, { ...pullInput, number: 588 })).toBe(true);
  expect(
    policy.excluded("readUrl", {
      url: "https://github.com/ZOOKA-AI/platform/pull/587",
    })
  ).toBe(true);
  expect(policy.excluded("commitGitHubFile", fileInput)).toBe(true);
  const prohibited = toolExclusions(
    `${twoSourceRequest} لا تستخدم GitHub.`,
    privateTools
  );
  expect(prohibited.excluded(fileName, fileInput)).toBe(true);
  expect(prohibited.excluded(pullName, pullInput)).toBe(true);
  expect(progressGuard([], prohibited.available, twoSourceRequest)).toEqual({
    activeTools: [],
    toolChoice: "none",
  });
});

it("makes both successful source receipts prerequisites, then waits for approval before any further edit or read", () => {
  const policy = toolExclusions(twoSourceRequest, privateTools);
  const step = (toolName: string, input: unknown, output: unknown) => ({
    toolCalls: [{ toolName }],
    toolResults: [{ toolName, input, output }],
  });
  const file = step(fileName, fileInput, {
    type: "file",
    path: "vercel.json",
    content: "{}",
  });
  const pull = step(pullName, pullInput, {
    number: 587,
    headSha: "a".repeat(40),
  });
  const saved = step("createDocument", {}, { persisted: true, id: "one" });
  const pending = {
    toolCalls: [{ toolName: "updateDocument" }],
    toolResults: [],
  };
  const stopped = { activeTools: [], toolChoice: "none" };
  const guard = (...steps: ReturnType<typeof step>[]) =>
    progressGuard(steps, policy.available, twoSourceRequest);
  expect(guard()).toEqual({
    activeTools: ["showTaskProgress", ...inputs],
    toolChoice: "required",
  });
  expect(guard(file)).toEqual({
    activeTools: [pullName],
    toolChoice: "required",
  });
  expect(guard(file, file)).toEqual({
    activeTools: [pullName],
    toolChoice: "required",
  });
  expect(
    guard(
      file,
      step(pullName, pullInput, { number: 999, headSha: "a".repeat(40) })
    )
  ).toEqual(stopped);
  expect(guard(file, step(pullName, pullInput, { ok: false }))).toEqual(
    stopped
  );
  expect(guard(file, pull)).toEqual({
    activeTools: ["createDocument"],
    toolChoice: "auto",
  });
  expect(guard(file, pull, saved)).toEqual({
    activeTools: ["updateDocument"],
    toolChoice: "auto",
  });
  expect(guard(file, pull, saved, pending)).toEqual(stopped);
});

it("counts two different literal URLs, not two responses from a single address", () => {
  const text =
    "Read https://example.test/a and https://example.test/B then create one private document.";
  const policy = toolExclusions(text, privateTools);
  expect(policy.available).toEqual([...drafts, "readUrl", "showTaskProgress"]);
  const result = (url: string) => ({
    toolCalls: [{ toolName: "readUrl" }],
    toolResults: [
      {
        toolName: "readUrl",
        input: { url },
        output: { url, status: 200, content: "first" },
      },
    ],
  });
  const first = result("https://example.test/a");
  const second = result("https://example.test/B");
  expect(
    progressGuard([first, first], policy.available, text)?.activeTools
  ).toEqual(["readUrl"]);
  expect(
    progressGuard([first, second], policy.available, text)?.activeTools
  ).toEqual(["createDocument"]);
  expect(policy.excluded("readUrl", { url: "https://example.test/b" })).toBe(
    true
  );
  expect(
    policy.excluded("readUrl", { url: "https://example.test/B?data=private" })
  ).toBe(true);
  expect(policy.excluded("readUrl", { url: "https://example.test/B" })).toBe(
    false
  );
});
it("uses the exact revision for a GitHub blob URL and honors a provider exclusion even for a literal link", () => {
  const text =
    "Read https://github.com/ZOOKA-AI/platform/blob/main/vercel.json and https://github.com/ZOOKA-AI/platform/pull/587 then write a private report.";
  const policy = toolExclusions(text, privateTools);
  expect(policy.available).toEqual([...drafts, ...inputs, "showTaskProgress"]);
  expect(policy.excluded(fileName, { ...fileInput, ref: "main" })).toBe(false);
  expect(policy.excluded(fileName, { ...fileInput, ref: "other" })).toBe(true);
  expect(
    toolExclusions(`${text} Do not use GitHub.`, privateTools).available
  ).not.toContain(fileName);
  const driveText =
    "Read https://docs.google.com/document/d/x then create a private document. Do not use Drive.";
  expect(
    toolExclusions(driveText, privateTools).excluded("readUrl", {
      url: "https://docs.google.com/document/d/x",
    })
  ).toBe(true);
});

it.each([
  "اقرأ مصدرين ثم أنشئ مستندًا خاصًا",
  "Read two URLs https://example.test/x then create one private draft.",
  "Read GitHub PR #587 then create one private report.",
])(
  "does not write when named inputs cannot be resolved unambiguously: %s",
  (text) => {
    const policy = toolExclusions(text, privateTools);
    expect(policy.requiresSourceReads).toBe(true);
    expect(progressGuard([], policy.available, text)).toEqual({
      activeTools: [],
      toolChoice: "none",
    });
  }
);

it.each([
  "اقرأ https://example.test/a وما تستخدمش https://example.test/b ثم أنشئ مستندًا خاصًا.",
  "Read https://example.test/a. Do not use this URL https://example.test/b. Create one private document.",
  "اقرأ https://example.test/a ولا تستخدم هذا الرابط https://example.test/b ثم أنشئ مستنداً خاصاً واحداً.",
  "Read https://example.test/a. Do not use: https://example.test/b. Create a private report.",
  "اقرأ https://example.test/a ولا تستخدم: https://example.test/b ثم أنشئ مستنداً خاصاً واحداً.",
  "Read https://example.test/a but don't ever use this specific URL: https://example.test/b. Create a private report.",
  "اقرأ من GitHub ZOOKA-AI/platform ملف vercel.json ولا تستخدم هذا الملف: next.config.ts ثم أنشئ مستندًا خاصًا.",
  "Read https://example.test/a. Do not use https://example.test/b. Create a private document.",
  "اقرأ https://example.test/a ولا تستخدم https://example.test/b ثم أنشئ مستندًا خاصًا.",
  "Read https://example.test/a and https://example.test/b then create a private report. Do not use https://example.test/b.",
  "Read https://example.test/a without reading https://example.test/b then create one private document.",
  "اقرأ https://example.test/a دون قراءة https://example.test/b ثم أنشئ مستنداً خاصاً واحداً.",
  "Read https://example.test/a but not https://example.test/b and create a private report.",
  "اقرأ https://example.test/a من غير ما تقرأ https://example.test/b ثم أنشئ مستندًا خاصًا.",
  "Read GitHub ZOOKA-AI/platform vercel.json excluding next.config.ts then create a private report.",
  "اقرأ من GitHub ZOOKA-AI/platform ملف vercel.json باستثناء next.config.ts ثم أنشئ مستندًا خاصًا.",
])("never treats a mixed source exclusion as consent: %s", (text) => {
  const policy = toolExclusions(text, privateTools);
  expect(policy.requiresSourceReads).toBe(true);
  expect(policy.excluded("readUrl", { url: "https://example.test/b" })).toBe(
    true
  );
  expect(
    policy.excluded(fileName, { ...fileInput, path: "next.config.ts" })
  ).toBe(true);
  expect(policy.available).not.toContain("createDocument");
  expect(progressGuard([], policy.available, text)).toEqual({
    activeTools: [],
    toolChoice: "none",
  });
});

it("does not treat path segments in a literal URL as instructions", () => {
  const policy = toolExclusions(
    "Read https://example.test/ignore and https://example.test/b then create a private document.",
    privateTools
  );
  expect(policy.excluded("readUrl", { url: "https://example.test/b" })).toBe(
    false
  );
  expect(
    policy.excluded("readUrl", { url: "https://example.test/ignore" })
  ).toBe(false);
});

it("never turns a source prohibition into an allowed HTTP read", () => {
  const request =
    "Do not read https://example.test/x. Create a private report.";
  expect(toolExclusions(request, privateTools).available).not.toContain(
    "readUrl"
  );
  expect(
    toolExclusions("Do not use GitHub", privateTools).excluded("readUrl", {
      url: "https://api.github.com/repos/a/b",
    })
  ).toBe(true);
});

it("executes two SDK reads before a single creation and pauses on the requested edit", async () => {
  const created = vi.fn(async () => ({ id: "one", persisted: true }));
  const edited = vi.fn(async () => ({ id: "one", persisted: true }));
  const registryTools = {
    readGitHubFile: tool({
      inputSchema: z.object({
        owner: z.string(),
        repo: z.string(),
        path: z.string(),
      }),
      execute: async () => ({
        type: "file",
        path: "vercel.json",
        content: "{}",
      }),
    }),
    inspectGitHubPullRequest: tool({
      inputSchema: z.object({
        owner: z.string(),
        repo: z.string(),
        number: z.number(),
      }),
      execute: async () => ({ number: 587, headSha: "b".repeat(40) }),
    }),
    createDocument: tool({ inputSchema: z.object({}), execute: created }),
    updateDocument: tool({
      inputSchema: z.object({ id: z.string() }),
      execute: edited,
      needsApproval: true,
    }),
    readDocument: tool({
      inputSchema: z.object({ id: z.string() }),
      execute: async () => ({ error: "must wait for the edit" }),
    }),
  };
  const policy = toolExclusions(twoSourceRequest, Object.keys(registryTools));
  const ledger = createExecutionLedger({
    log: vi.fn(),
    enforceStepToolScope: true,
  });
  const tools: ToolSet = ledger.wrapTools(registryTools, policy.excluded);
  const calls = [
    { toolName: fileName, input: fileInput },
    { toolName: pullName, input: pullInput },
    { toolName: "createDocument", input: {} },
    { toolName: "updateDocument", input: { id: "one" } },
  ];
  let index = 0;
  const model = new MockLanguageModelV3({
    doStream: async () => {
      const call = calls[index++];
      return {
        stream: simulateReadableStream({
          chunks: [
            {
              type: "tool-call",
              toolName: call.toolName,
              toolCallId: `step-${index}`,
              input: JSON.stringify(call.input),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
            },
          ],
        }),
      };
    },
  });
  const result = streamText({
    model,
    prompt: twoSourceRequest,
    tools,
    stopWhen: stepCountIs(6),
    prepareStep: ({ steps }) => {
      const guard = progressGuard(steps, policy.available, twoSourceRequest);
      const activeTools = guard?.activeTools ?? policy.available;
      return {
        ...guard,
        activeTools,
        experimental_context: new Set(activeTools),
      };
    },
  });
  await result.consumeStream();
  expect(model.doStreamCalls.map((s) => s.tools?.map((x) => x.name))).toEqual([
    inputs,
    [pullName],
    ["createDocument"],
    ["updateDocument"],
  ]);
  expect((await result.steps).at(-1)?.content).toContainEqual(
    expect.objectContaining({ type: "tool-approval-request" })
  );
  expect(ledger.entries().map((entry) => entry.tool)).toEqual([
    ...inputs,
    "createDocument",
  ]);
  expect(created).toHaveBeenCalledOnce();
  expect(edited).not.toHaveBeenCalled();
});

it.each([
  "Create one private document after reading https://example.test/a.",
  "أنشئ مستنداً خاصاً واحداً بعد قراءة https://example.test/a.",
  "Do not use Google Drive. Create a private document after reading https://example.test/a.",
  "Do not use Google Drive and read https://example.test/a then create one private document.",
  "Do not use Google Drive, read https://example.test/a then create one private document.",
  "لا تستخدم جوجل درايف، اقرأ https://example.test/a ثم أنشئ مستنداً خاصاً.",
  "Read https://example.test/a without using Google Drive then create one private document.",
  "اقرأ https://example.test/a دون استخدام جوجل درايف ثم أنشئ مستندًا خاصًا.",
])("requires only the affirmative source before writing: %s", (text) => {
  const policy = toolExclusions(text, privateTools);
  const url = "https://example.test/a";
  expect(policy.requiresSourceReads).toBe(true);
  expect(policy.excluded("readUrl", { url })).toBe(false);
  expect(policy.excluded("readUrl", { url: "https://example.test/b" })).toBe(
    true
  );
  expect(progressGuard([], policy.available, text)?.activeTools).not.toContain(
    "createDocument"
  );
  const read = {
    toolCalls: [{ toolName: "readUrl" }],
    toolResults: [
      {
        toolName: "readUrl",
        input: { url },
        output: { url, status: 200, content: "data" },
      },
    ],
  };
  expect(progressGuard([read], policy.available, text)?.activeTools).toEqual([
    "createDocument",
  ]);
});

it.each([
  "Create one private document after reading these two sources https://example.test/a and https://example.test/b. Update it after my approval and read it.",
  "أنشئ مستندًا خاصًا واحدًا بعد قراءة المصدرين https://example.test/a وhttps://example.test/b ثم عدله بعد موافقتي.",
])("requires both exact links even when the draft comes first: %s", (text) => {
  const policy = toolExclusions(text, privateTools);
  expect(policy.requiresSourceReads).toBe(true);
  expect(
    policy.excluded("readUrl", { url: "https://example.test/not-requested" })
  ).toBe(true);
  const read = (url: string) => ({
    toolCalls: [{ toolName: "readUrl" }],
    toolResults: [
      {
        toolName: "readUrl",
        input: { url },
        output: { url, status: 200, content: "data" },
      },
    ],
  });
  const first = read("https://example.test/a");
  const second = read("https://example.test/b");
  expect(progressGuard([first], policy.available, text)?.activeTools).toEqual([
    "readUrl",
  ]);
  expect(
    progressGuard([first, second], policy.available, text)?.activeTools
  ).toEqual(["createDocument"]);
});

it.each([
  "Create one private document after reading the spreadsheet.",
  "أنشئ مستنداً خاصاً بعد قراءة المصدر المذكور.",
  "Create one private document after reading https://example.test/a and https://example.test/b.",
  "Create one private document from two sources. Do not read https://example.test/a or https://example.test/b",
  "Create one private document after reading two links https://example.test/a and https://example.test/a",
  "Create one private document after reading two links https://example.test/a and https://example.test/b and https://example.test/c",
  "أنشئ مستندًا خاصًا بعد قراءة المصدرين ولا تستخدم أي روابط أخرى",
])("does not authorize reads or writes for ambiguous sources: %s", (text) => {
  const policy = toolExclusions(text, privateTools);
  expect(policy.requiresSourceReads).toBe(true);
  expect(policy.available).not.toContain("readUrl");
  expect(policy.available).not.toContain("createDocument");
  expect(policy.available).not.toContain("updateDocument");
});

it.each([
  ["جيميل", "https://mail.google.com/mail/u/0"],
  ["X", "https://x.com/example"],
  ["جوجل درايف", "https://docs.google.com/document/d/x"],
])("does not reopen generic URL access after banning %s", (provider, url) => {
  for (const command of [" واقرأ", "\nاقرأ"]) {
    const prompt = `لا تستخدم ${provider}${command} ${url} ثم أنشئ مستندًا خاصًا واحدًا`;
    const policy = toolExclusions(prompt, privateTools);
    expect(policy.excluded("readUrl", { url })).toBe(true);
    expect(policy.available).not.toContain("createDocument");
  }
});

it.each([" واقرأ", " و اقرأ", "\nاقرأ", "\r\nواقرأ"])(
  "keeps an Arabic provider ban separate from a new read command %j",
  (command) => {
    const prompt = `لا تستخدم جوجل درايف${command} الملفين vercel.json وapp/manifest.ts من GitHub ZOOKA-AI/platform ثم أنشئ مستندًا خاصًا واحدًا`;
    const policy = toolExclusions(prompt, privateTools);
    expect(policy.instruction).toContain("google_drive");
    expect(policy.excluded("searchGoogleDrive")).toBe(true);
    expect(policy.excluded(fileName, fileInput)).toBe(false);
    const second = { ...repo, path: "app/manifest.ts" };
    expect(policy.excluded(fileName, second)).toBe(false);
    expect(policy.excluded(fileName, { ...repo, path: "other.ts" })).toBe(true);
    const read = (input: typeof fileInput) => ({
      toolCalls: [{ toolName: fileName, input }],
      toolResults: [
        {
          toolName: fileName,
          input,
          output: { type: "file", path: input.path, content: "sample" },
        },
      ],
    });
    expect(
      progressGuard([read(fileInput)], policy.available, prompt)?.activeTools
    ).toEqual([fileName]);
    expect(
      progressGuard([read(fileInput), read(second)], policy.available, prompt)
        ?.activeTools
    ).toEqual(["createDocument"]);
    expect(
      toolExclusions(
        prompt.replace("جوجل درايف", "GitHub"),
        privateTools
      ).excluded(fileName, fileInput)
    ).toBe(true);
    for (const denied of [
      prompt.replace("جوجل درايف", "هذا المصدر"),
      prompt.replace("جوجل درايف", "vercel.json"),
      `${prompt} ولا تستخدم app/manifest.ts`,
      prompt.replace("جوجل درايف", "جوجل درايف ولا تستخدم هذا الملف"),
    ]) {
      const blocked = toolExclusions(denied, privateTools);
      expect(blocked.excluded(fileName, fileInput)).toBe(true);
      expect(blocked.available).not.toContain("createDocument");
    }
  }
);

it("requires both GitHub files when Arabic joins the second path with و", () => {
  const text =
    "اقرأ ملفي vercel.json وnext.config.ts من GitHub ZOOKA-AI/platform واستخرج schedule وoutput ثم أنشئ مستندًا خاصًا واحدًا واكتب فيه النتيجة ثم عدله بعد موافقتي واقرأه.";
  const policy = toolExclusions(text, privateTools);
  const second = { ...fileInput, path: "next.config.ts" };
  expect(policy.requiresSourceReads).toBe(true);
  expect(policy.excluded(fileName, fileInput)).toBe(false);
  expect(policy.excluded(fileName, second)).toBe(false);
  expect(
    policy.excluded(fileName, { ...second, path: "وnext.config.ts" })
  ).toBe(true);
  expect(policy.excluded(fileName, { ...second, repo: "another" })).toBe(true);
  expect(policy.excluded(fileName, { ...second, path: "package.json" })).toBe(
    true
  );
  const result = (input: typeof fileInput) => ({
    toolCalls: [{ toolName: fileName }],
    toolResults: [
      {
        toolName: fileName,
        input,
        output: { type: "file", path: input.path, content: "sample" },
      },
    ],
  });
  const guard = (...steps: ReturnType<typeof result>[]) =>
    progressGuard(steps, policy.available, text)?.activeTools;
  expect(guard(result(fileInput), result(fileInput))).toEqual([fileName]);
  expect(guard(result(second))).toEqual([fileName]);
  expect(guard(result(fileInput), result(second))).toEqual(["createDocument"]);
});
