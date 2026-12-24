import { describe, expect, it, vi } from "vitest";
import {
  detectChatSecrets,
  FIRST_PARTY_SECRET_KINDS,
  redactChatMessages,
} from "@/lib/chat-secret-detection";

const githubTokenFixture = ["gh", "p_", "a".repeat(36)].join("");

const fixtures = [
  ["ZOOKA_MCP_KEY", ["zk", "_mcp_", "a".repeat(29), "-_A"].join("")],
  ["GITHUB_TOKEN", githubTokenFixture],
  ["GITHUB_TOKEN", ["gh", "o_", "a".repeat(36)].join("")],
  ["GITHUB_TOKEN", ["gh", "s_", "a".repeat(36)].join("")],
  ["GITHUB_TOKEN", ["gh", "u_", "a".repeat(36)].join("")],
  ["GITHUB_TOKEN", ["gh", "r_", "a".repeat(36)].join("")],
  ["GITHUB_TOKEN", ["github", "_pat_", "a".repeat(24), "_"].join("")],
  ["VERCEL_TOKEN", ["vc", "p_", "b".repeat(24), "-"].join("")],
  ["SUPABASE_TOKEN", ["sb", "p_", "c".repeat(24), "_"].join("")],
  ["OPENAI_KEY", ["s", "k-", "d".repeat(24)].join("")],
  ["ANTHROPIC_KEY", ["sk", "-ant-", "e".repeat(24), "_"].join("")],
  ["GROQ_KEY", ["gs", "k_", "f".repeat(24)].join("")],
  ["GEMINI_KEY", ["AI", "za", "g".repeat(35)].join("")],
  ["TELEGRAM_TOKEN", ["123456", ":", "h".repeat(34), "-"].join("")],
  [
    "JWT",
    ["eyJ", "a".repeat(12), ".", "b".repeat(12), ".", "c".repeat(12)].join(""),
  ],
  ["STRIPE_KEY", ["sk", "_live_", "z".repeat(24)].join("")],
  ["STRIPE_KEY", ["rk", "_live_", "z".repeat(24)].join("")],
];

describe("chat secret detection", () => {
  it("detects complete common credentials, including trailing punctuation in their alphabet", () => {
    for (const [kind, value] of fixtures) {
      expect(detectChatSecrets(`use ${value} now`)).toEqual([
        { kind, value, start: 4, end: 4 + value.length },
      ]);
    }
  });

  it("ignores ordinary text, placeholders and short prefixes", () => {
    for (const text of [
      "hello world",
      "use a key in settings",
      "ghp_short",
      ...["o", "s", "u", "r"].map((prefix) =>
        ["gh", prefix, "_short"].join("")
      ),
      ["gh", "x_", "a".repeat(36)].join(""),
      "sk-test",
      "example.com",
      "abc.def.ghi",
    ]) {
      expect(detectChatSecrets(text)).toEqual([]);
    }
  });

  it("deduplicates values, replaces all occurrences and handles split and nested parts", async () => {
    const secret = githubTokenFixture;
    const save = vi.fn(async () => "GITHUB_TOKEN_ABC");
    const input = [
      {
        id: "1",
        parts: [
          { type: "text", text: `before ${secret.slice(0, 10)}` },
          { type: "text", text: `${secret.slice(10)} after` },
        ],
      },
      {
        id: "2",
        parts: [
          {
            type: "tool",
            input: { token: secret, repeat: `${secret} ${secret}` },
          },
        ],
      },
    ];
    const safe = await redactChatMessages(input, save);
    expect(save).toHaveBeenCalledTimes(1);
    expect(safe[0].parts[0]).toMatchObject({
      text: "before 🔒 $GITHUB_TOKEN_ABC",
    });
    expect(safe[0].parts[1]).toMatchObject({ text: " after" });
    expect(JSON.stringify(safe)).not.toContain(secret);
    expect(JSON.stringify(input)).toContain(secret);
  });

  it("redacts first-party MCP credentials without storing a second raw bearer key", async () => {
    const secret = ["zk", "_mcp_", "a".repeat(29), "-_A"].join("");
    const escaped = secret.replaceAll("_", "\\_");
    const save = vi.fn(async () => "UNUSED");
    const input = [
      {
        parts: [
          { type: "text", text: secret.slice(0, 12) },
          { type: "text", text: secret.slice(12) },
        ],
      },
      { parts: [{ type: "text", text: escaped }] },
      { parts: [{ type: "tool", input: { token: secret } }] },
    ];
    const safe = await redactChatMessages(input, save);
    expect(save).not.toHaveBeenCalled();
    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain("a".repeat(29));
    expect(serialized).toContain(
      "[ZOOKA MCP credential redacted; rotate it in Settings → MCP]"
    );
    expect(detectChatSecrets(["zk", "_mcp_", "short"].join(""))).toEqual([]);
  });

  it("redacts a dash-escaped MCP key, and leaves a longer identifier that is not a key", async () => {
    const secret = ["zk", "_mcp_", "a".repeat(29), "-_A"].join("");
    const save = vi.fn(async () => "UNUSED");
    const dashEscaped = secret.replaceAll("-", "\\-");
    const escaped = await redactChatMessages(
      [{ parts: [{ type: "text", text: dashEscaped }] }],
      save
    );
    expect(JSON.stringify(escaped)).not.toContain("a".repeat(29));
    const identifier = "see zk_mcp_tool_registry_configuration_v2_final_x";
    const kept = await redactChatMessages(
      [{ parts: [{ type: "text", text: identifier }] }],
      save
    );
    expect(JSON.stringify(kept)).toContain(identifier);
    expect(save).not.toHaveBeenCalled();
  });

  it.each([
    ["task-", "an OpenAI-shaped prefix"],
    ["risk-", "an OpenAI-shaped prefix"],
    ["1234567:", "a Telegram-shaped prefix"],
  ])(
    "a key after %s (%s) is redacted as a ZOOKA key in both modes, never vaulted",
    async (prefix) => {
      const secret = ["zk", "_mcp_", "b".repeat(29), "-_A"].join("");
      for (const kinds of [undefined, FIRST_PARTY_SECRET_KINDS]) {
        const save = vi.fn(async () => "VAULTED");
        const safe = await redactChatMessages(
          [{ parts: [{ type: "text", text: `${prefix}${secret}` }] }],
          save,
          { kinds }
        );
        const serialized = JSON.stringify(safe);
        expect(serialized).not.toContain("b".repeat(29));
        expect(serialized).toContain(
          "[ZOOKA MCP credential redacted; rotate it in Settings → MCP]"
        );
        expect(save).not.toHaveBeenCalled();
      }
    }
  );

  it("a third-party key glued in front of a ZOOKA key is still vaulted, the key still redacted", async () => {
    const key = ["zk", "_mcp_", "d".repeat(29), "-_A"].join("");
    const anthropic = ["sk", "-ant-", "c".repeat(25)].join("");
    const save = vi.fn(async (kind: string) => `${kind}_1`);
    const safe = JSON.stringify(
      await redactChatMessages(
        [{ parts: [{ type: "text", text: `${anthropic}${key}` }] }],
        save
      )
    );
    expect(safe).not.toContain("c".repeat(25));
    expect(safe).not.toContain("d".repeat(29));
    expect(save).toHaveBeenCalledWith("ANTHROPIC_KEY", anthropic);
    expect(save).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("zk_mcp_")
    );
  });

  it("the detection-off pass never refuses what it never refused before", async () => {
    const save = vi.fn(async () => "UNUSED");
    await expect(
      redactChatMessages(
        [{ parts: [{ type: "tool", output: { "data:foo": 1 } }] }],
        save,
        { kinds: FIRST_PARTY_SECRET_KINDS }
      )
    ).resolves.toBeDefined();
    await expect(
      redactChatMessages(
        [{ parts: [{ type: "tool", output: { "data:foo": 1 } }] }],
        save
      )
    ).rejects.toThrow();
  });

  it("with detection off, redacts only first-party keys and keeps every other behavior", async () => {
    const secret = ["zk", "_mcp_", "a".repeat(29), "-_A"].join("");
    const save = vi.fn(async () => "UNUSED");
    const input = [
      {
        parts: [
          {
            type: "text",
            text: `mcp ${secret} and github ${githubTokenFixture}`,
          },
        ],
      },
      { parts: [{ type: "file", url: "data:image/webp;base64,AAAA" }] },
    ];
    const safe = await redactChatMessages(input, save, {
      kinds: FIRST_PARTY_SECRET_KINDS,
    });
    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain(secret);
    // The workspace chose not to vault other credentials: they are left as typed.
    expect(serialized).toContain(githubTokenFixture);
    // An image encoding detection-off never refused is still accepted.
    expect(serialized).toContain("data:image/webp;base64,AAAA");
    expect(save).not.toHaveBeenCalled();
  });

  it("fails closed on vault errors and hidden credentials inside data URLs", async () => {
    const secret = githubTokenFixture;
    await expect(
      redactChatMessages(
        [{ parts: [{ type: "text", text: secret }] }],
        async () => {
          throw new Error(secret);
        }
      )
    ).rejects.toThrow();
    const encoded = Buffer.from(`image${secret}`).toString("base64");
    await expect(
      redactChatMessages(
        [
          {
            parts: [{ type: "file", url: `data:image/png;base64,${encoded}` }],
          },
        ],
        async () => "NAME"
      )
    ).rejects.toThrow("unsafe chat input");
  });

  it("preserves safe image data URLs", async () => {
    const url = `data:image/png;base64,${Buffer.from("safe image bytes").toString("base64")}`;
    const messages = [
      {
        parts: [
          { type: "file", url },
          { type: "file", url: "data:image/jpeg,safe%20image" },
          { type: "text", text: "data: example" },
        ],
      },
    ];
    expect(await redactChatMessages(messages, async () => "NAME")).toEqual(
      messages
    );
  });
});
