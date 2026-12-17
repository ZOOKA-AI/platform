import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MultimodalInput } from "@/components/multimodal-input";
import { agentPresets } from "@/lib/ai/agent-presets";

type ButtonProps = ComponentProps<"button"> & { "data-testid"?: string };
type ComposerProps = ComponentProps<typeof MultimodalInput>;
const state = vi.hoisted(() => ({
  buttons: new Map<string, ButtonProps>(),
  form: null as ComponentProps<"form"> | null,
  lang: "ar" as "ar" | "en",
  unavailable: new Set<string>(),
  ready: true,
  storedInput: vi.fn(),
}));

vi.mock("usehooks-ts", () => ({
  useWindowSize: () => ({ width: 390, height: 844 }),
  useLocalStorage: () => ["", state.storedInput],
}));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({
    lang: state.lang,
    canUseAgentMode: true,
    hasAgentPlan: true,
    agentRunsRemaining: 10,
    isGuest: false,
  }),
}));
vi.mock("@/components/ai-elements/use-model-availability", () => ({
  useModelAvailability: () => ({
    ready: state.ready,
    unavailable: state.unavailable,
    fallbackId: null,
    needsCredit: new Set<string>(),
    unitsByPlan: {},
  }),
}));
vi.mock("@/hooks/use-voice-mode", () => ({
  useVoiceMode: () => ({ voiceMode: false, toggleVoiceMode: vi.fn() }),
  speakText: vi.fn(),
}));
vi.mock("@/components/live-session-console", () => ({
  LiveSessionConsole: () =>
    createElement("button", { type: "button", "aria-label": "Live session" }),
}));
vi.mock("@/components/voice-input-button", () => ({
  VoiceInputButton: () =>
    createElement("button", { type: "button", "aria-label": "Dictate" }),
}));
vi.mock("@/components/preview-attachment", () => ({
  PreviewAttachment: () => createElement("span", {}, "Attached image"),
}));
vi.mock("@/components/suggested-actions", () => ({
  SuggestedActions: () => null,
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    size: _size,
    variant: _variant,
    asChild: _asChild,
    ...props
  }: ButtonProps & {
    size?: unknown;
    variant?: unknown;
    asChild?: unknown;
  }) => {
    if (props["data-testid"]) {
      state.buttons.set(props["data-testid"], props);
    }
    return createElement("button", { type: "submit", ...props });
  },
}));
vi.mock("@/components/elements/prompt-input", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/elements/prompt-input")>();
  return {
    ...actual,
    PromptInput: (props: ComponentProps<"form">) => {
      state.form = props;
      return createElement("form", props);
    },
  };
});

function props(overrides: Partial<ComposerProps> = {}): ComposerProps {
  return {
    chatId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    input: "",
    setInput: vi.fn(),
    status: "ready",
    stop: vi.fn(),
    attachments: [],
    setAttachments: vi.fn(),
    messages: [],
    setMessages: vi.fn(),
    sendMessage: vi.fn(),
    selectedVisibilityType: "private",
    selectedModelId: "openai/gpt-4.1-mini",
    agentMode: true,
    onAgentModeChange: vi.fn(),
    onModelChange: vi.fn(),
    onRetry: vi.fn(),
    ...overrides,
  };
}

function render(input: ComposerProps) {
  return renderToStaticMarkup(createElement(MultimodalInput, input));
}

beforeEach(() => {
  state.buttons.clear();
  state.form = null;
  state.lang = "ar";
  state.unavailable = new Set();
  state.ready = true;
  state.storedInput.mockClear();
  vi.stubGlobal("window", {
    location: { search: "" },
    history: { pushState: vi.fn() },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// Render the actual composer and invoke captured public controls. Voice/live and
// storage are isolated boundaries; these tests never call a provider or microphone.
describe("composer actions", () => {
  it.each(["submitted", "streaming"] as const)(
    "keeps a working Stop action while %s, even with an empty draft",
    (status) => {
      const input = props({ status });
      render(input);
      const stop = state.buttons.get("stop-button");
      expect(stop?.type).toBe("button");
      expect(stop?.["aria-label"]).toBe("إيقاف الرد");
      expect(state.buttons.has("send-button")).toBe(false);
      stop?.onClick?.({ preventDefault: vi.fn() } as never);
      expect(input.stop).toHaveBeenCalledOnce();
      expect(input.sendMessage).not.toHaveBeenCalled();
    }
  );

  it("allows an uploaded image to be submitted without an invented text message", () => {
    const image = {
      url: "https://example.invalid/test.png",
      name: "test.png",
      contentType: "image/png",
    };
    const input = props({ attachments: [image] });
    render(input);
    expect(state.buttons.get("send-button")?.disabled).toBe(false);
    state.form?.onSubmit?.({ preventDefault: vi.fn() } as never);
    expect(input.sendMessage).toHaveBeenCalledWith({
      role: "user",
      parts: [
        {
          type: "file",
          url: image.url,
          name: image.name,
          mediaType: image.contentType,
        },
      ],
    });
    expect(input.setAttachments).toHaveBeenCalledWith([]);
  });

  it("still refuses an empty draft and preserves normal text submission", () => {
    const empty = props();
    render(empty);
    expect(state.buttons.get("send-button")?.disabled).toBe(true);
    state.form?.onSubmit?.({ preventDefault: vi.fn() } as never);
    expect(empty.sendMessage).not.toHaveBeenCalled();
    const text = props({ input: "رتّب مهمتي" });
    render(text);
    expect(state.buttons.get("send-button")?.disabled).toBe(false);
    state.form?.onSubmit?.({ preventDefault: vi.fn() } as never);
    expect(text.sendMessage).toHaveBeenCalledWith({
      role: "user",
      parts: [{ type: "text", text: "رتّب مهمتي" }],
    });
  });

  it.each(["ar", "en"] as const)(
    "keeps templates outside the writing form and fills a draft without sending (%s)",
    (lang) => {
      state.lang = lang;
      const input = props();
      const markup = render(input);
      expect(markup.indexOf("</details>")).toBeLessThan(
        markup.indexOf("<form")
      );
      expect(
        markup.slice(markup.indexOf("<details"), markup.indexOf("<summary"))
      ).not.toContain("open=");
      const preset = agentPresets[0];
      const button = state.buttons.get(`agent-preset-${preset.id}`);
      expect(button?.type).toBe("button");
      button?.onClick?.({} as never);
      expect(input.setInput).toHaveBeenCalledWith(preset.prompt[lang]);
      expect(input.onModelChange).toHaveBeenCalledWith(preset.modelIds[0]);
      expect(input.sendMessage).not.toHaveBeenCalled();
    }
  );

  it("does not offer a template whose configured models are unavailable", () => {
    for (const preset of agentPresets) {
      for (const id of preset.modelIds) {
        state.unavailable.add(id);
      }
    }
    render(props());
    expect(
      [...state.buttons.keys()].filter((key) => key.startsWith("agent-preset-"))
    ).toEqual([]);
  });

  it("retains model selection, agent mode, attachments, dictation, reply audio and live session controls", () => {
    const html = render(props());
    for (const id of [
      "agent-mode-toggle",
      "model-selector-trigger",
      "attachments-button",
      "speak-reply-button",
      "voice-mode-toggle",
      "send-button",
    ]) {
      expect(state.buttons.has(id)).toBe(true);
    }
    expect(html).toContain('aria-label="Dictate"');
    expect(html).toContain('aria-label="Live session"');
  });

  it("puts add, mode, model, dictation and send on one row and keeps folded voice tools mounted", () => {
    const html = render(props());
    const more = state.buttons.get("composer-more-toggle");
    expect(more?.type).toBe("button");
    expect(more?.["aria-expanded"]).toBe(false);
    // Folded on a narrow box, the voice extras are still rendered, so a live call keeps running.
    expect(html).toMatch(
      /data-open="false"[^>]*>[\s\S]*data-testid="speak-reply-button"/
    );
    expect(html.indexOf('data-testid="attachments-button"')).toBeLessThan(
      html.indexOf('data-testid="agent-mode-toggle"')
    );
    expect(html.indexOf('aria-label="Dictate"')).toBeLessThan(
      html.indexOf('data-testid="send-button"')
    );
  });

  it("shows the long agent hints only before the first message", () => {
    const fresh = render(props());
    expect(fresh).toContain('data-testid="agent-workflow-guidance"');
    const ongoing = render(
      props({
        messages: [
          { id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] },
        ] as never,
      })
    );
    expect(ongoing).not.toContain('data-testid="agent-workflow-guidance"');
    expect(ongoing).not.toContain('data-testid="agent-mode-hint"');
    expect(ongoing).toContain('data-testid="agent-mode-usage"');
  });

  it.each(["submitted", "streaming"] as const)(
    "queues a message written while a reply is %s instead of refusing it",
    (status) => {
      const input = props({ status, input: "وبعدين لخّص الملف" });
      render(input);
      expect(state.buttons.get("queue-button")?.type).toBe("submit");
      expect(state.buttons.has("stop-button")).toBe(true);
      state.form?.onSubmit?.({ preventDefault: vi.fn() } as never);
      // Nothing is sent while the current reply runs; the draft box is cleared for the next idea.
      expect(input.sendMessage).not.toHaveBeenCalled();
      expect(input.setInput).toHaveBeenCalledWith("");
    }
  );

  it("offers no queue button while a reply runs with an empty draft", () => {
    render(props({ status: "streaming" }));
    expect(state.buttons.has("queue-button")).toBe(false);
  });
});
