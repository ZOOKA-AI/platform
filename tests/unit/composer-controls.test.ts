import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MultimodalInput } from "@/components/multimodal-input";
import { agentPresets } from "@/lib/ai/agent-presets";

type ButtonProps = ComponentProps<"button"> & { "data-testid"?: string };
type ComposerProps = ComponentProps<typeof MultimodalInput>;
const state = vi.hoisted(() => ({
  buttons: new Map<string, ButtonProps>(),
  field: {} as ComponentProps<"textarea">,
  form: null as ComponentProps<"form"> | null,
  lang: "ar" as "ar" | "en",
  coolingDown: new Set<string>(),
  needsCredit: new Set<string>(),
  unavailable: new Set<string>(),
  ready: true,
  allowed: true,
  remaining: 10,
  guest: false,
  canUseAgentMode: true,
  hasAgentPlan: true,
  isGuest: false,
  storedInput: vi.fn(),
}));

vi.mock("usehooks-ts", () => ({
  useWindowSize: () => ({ width: 390, height: 844 }),
  useLocalStorage: () => ["", state.storedInput],
}));
vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({
    lang: state.lang,
    canUseAgentMode: state.canUseAgentMode && state.allowed,
    hasAgentPlan: state.hasAgentPlan,
    agentRunsRemaining: state.remaining,
    isGuest: state.isGuest || state.guest,
  }),
}));
vi.mock("@/components/ai-elements/use-model-availability", () => ({
  useModelAvailability: () => ({
    ready: state.ready,
    unavailable: state.unavailable,
    fallbackId: "openai/gpt-4.1-mini",
    coolingDown: state.coolingDown,
    accessDenied: new Set<string>(),
    needsCredit: state.needsCredit,
    unitsByPlan: {},
  }),
}));
// Render dialog children in place during SSR. Capture real item attributes without opening a portal.
vi.mock("@/components/ai-elements/model-selector", () => ({
  ModelSelector: ({ children }: ComponentProps<"div">) => children,
  ModelSelectorTrigger: ({ children }: ComponentProps<"div">) => children,
  ModelSelectorContent: "div",
  ModelSelectorList: "div",
  ModelSelectorInput: "input",
  ModelSelectorGroup: ({
    children,
    heading,
  }: ComponentProps<"div"> & { heading: string }) =>
    createElement("section", { "aria-label": heading }, children),
  ModelSelectorItem: ({ onSelect, ...props }: ButtonProps) =>
    createElement("button", {
      ...props,
      type: "button",
      "data-selectable": Boolean(onSelect),
    }),
  ModelSelectorName: "span",
  ModelSelectorLogo: () => null,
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
    PromptInputTextarea: (
      field: ComponentProps<typeof actual.PromptInputTextarea>
    ) => {
      state.field = field;
      return createElement(actual.PromptInputTextarea, field);
    },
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
  state.canUseAgentMode = true;
  state.hasAgentPlan = true;
  state.isGuest = false;
  state.unavailable = new Set();
  state.coolingDown = new Set();
  state.needsCredit = new Set();
  state.ready = true;
  state.allowed = true;
  state.guest = false;
  state.storedInput.mockClear();
  vi.stubGlobal("window", {
    location: { search: "" },
    history: { pushState: vi.fn() },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// Render real controls with voice, storage and provider calls isolated.
describe("agent starter", () => {
  it.each([
    ["ar", " ", "اسألني عن هدفي واقترح خطة"],
    ["en", "Enter", "Ask my goal and suggest a plan"],
  ] as const)("sends just the visible %s starter once", (lang, key, text) => {
    state.lang = lang;
    const input = props();
    window.location.search = "?mode=work";
    const html = render(input);
    expect(html).toContain('data-testid="agent-starter"');
    expect(state.field.placeholder).toBe(text);
    expect(state.field.value).toBe("");
    expect(state.buttons.get("send-button")?.disabled).toBe(true);
    expect(input.sendMessage).not.toHaveBeenCalled();
    const preventDefault = vi.fn();
    for (let i = 0; i < 2; i++) {
      state.field.onKeyDown?.({
        key,
        currentTarget: { value: "" },
        nativeEvent: {},
        preventDefault,
      } as never);
    }
    expect(preventDefault).toHaveBeenCalled();
    expect(input.sendMessage).toHaveBeenCalledExactlyOnceWith({
      role: "user",
      parts: [{ type: "text", text }],
    });
    expect(window.history.pushState).toHaveBeenCalledExactlyOnceWith(
      {},
      "",
      `/chat/${input.chatId}?mode=work`
    );
  });

  it("leaves modified keys, IME, held keys, live drafts and paste alone", () => {
    const input = props();
    render(input);
    const preventDefault = vi.fn();
    for (const extra of [
      { shiftKey: true },
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
      { repeat: true },
      { nativeEvent: { isComposing: true } },
      { nativeEvent: { keyCode: 229 } },
      { defaultPrevented: true },
      { currentTarget: { value: "draft" } },
      { key: "Tab" },
    ]) {
      state.field.onKeyDown?.({
        key: "Enter",
        currentTarget: { value: "" },
        nativeEvent: {},
        preventDefault,
        ...extra,
      } as never);
      state.field.onKeyUp?.({} as never);
    }
    for (const inputType of [
      "insertFromPaste",
      "insertFromDrop",
      "insertCompositionText",
      "insertReplacementText",
    ]) {
      const target = { value: " " };
      state.field.onChange?.({
        currentTarget: target,
        target,
        nativeEvent: { inputType, data: " " },
      } as never);
    }
    expect(input.setInput).toHaveBeenCalledWith(" ");
    expect(preventDefault).not.toHaveBeenCalled();
    expect(input.sendMessage).not.toHaveBeenCalled();
  });

  it("does not start an agent behind the open browser dock", () => {
    const input = props();
    render(input);
    vi.stubGlobal("document", {
      getElementById: (id: string) =>
        id === "agent-browser-panel" ? {} : null,
    });
    state.field.onKeyDown?.({
      key: " ",
      currentTarget: { value: "" },
      nativeEvent: {},
      preventDefault: vi.fn(),
    } as never);
    expect(input.sendMessage).not.toHaveBeenCalled();
  });

  it("accepts a plain soft-keyboard space without keydown", () => {
    const input = props();
    render(input);
    const target = { value: " " };
    state.field.onChange?.({
      currentTarget: target,
      target,
      nativeEvent: { inputType: "insertText", data: " " },
    } as never);
    expect(input.sendMessage).toHaveBeenCalledExactlyOnceWith({
      role: "user",
      parts: [{ type: "text", text: state.field.placeholder }],
    });
  });

  it("never offers the shortcut outside a ready blank agent chat", () => {
    function hidden(overrides: Partial<ComposerProps> = {}) {
      expect(render(props(overrides))).not.toContain(
        'data-testid="agent-starter"'
      );
      expect(state.field.onKeyDown).toBeUndefined();
    }
    hidden({ agentMode: false });
    hidden({ privateDraft: true });
    hidden({ input: " " });
    hidden({ input: "مسودة" });
    hidden({ messages: [{ role: "user", id: "previous", parts: [] }] });
    hidden({
      attachments: [{ name: "a.png", url: "/image", contentType: "image/png" }],
    });
    for (const status of ["streaming", "submitted", "error"] as const) {
      hidden({ status });
    }
    state.guest = true;
    hidden();
    state.guest = false;
    state.remaining = 0;
    hidden();
    state.remaining = 10;
    state.allowed = false;
    hidden();
    state.allowed = true;
    state.ready = false;
    hidden();
    state.ready = true;
    state.unavailable.add("openai/gpt-4.1-mini");
    hidden();
  });
});

describe("composer actions", () => {
  it.each(["ready", "submitted", "streaming", "error"] as const)(
    "offers an explicit non-submit retry only after a failed request (%s)",
    (status) => {
      const input = props({ status, input: "draft" });
      render(input);
      const retry = state.buttons.get("retry-response");
      expect(Boolean(retry)).toBe(status === "error");
      if (retry) {
        expect(retry.type).toBe("button");
        retry.onClick?.({} as never);
        expect(input.onRetry).toHaveBeenCalledOnce();
      }
      expect(input.sendMessage).not.toHaveBeenCalled();
      expect(input.setInput).not.toHaveBeenCalled();
    }
  );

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

describe("model selector groups", () => {
  it("preserves a draft from a cooling chat through Enter, Retry and queue controls", () => {
    const selectedModelId = "groq/gpt-oss-20b";
    state.unavailable.add(selectedModelId);
    state.coolingDown.add(selectedModelId);
    const input = props({
      input: "do not lose me",
      selectedModelId,
      status: "error",
    });
    expect(render(input)).toContain('data-testid="model-send-blocked"');
    expect(state.buttons.get("send-button")?.disabled).toBe(true);
    expect(state.buttons.has("retry-response")).toBe(false);
    state.form?.onSubmit?.({ preventDefault: vi.fn() } as never);
    render({ ...input, status: "streaming" });
    expect(state.buttons.get("queue-button")?.disabled).toBe(true);
    expect(state.buttons.has("stop-button")).toBe(true);
    state.form?.onSubmit?.({ preventDefault: vi.fn() } as never);
    expect(input.sendMessage).not.toHaveBeenCalled();
    expect(input.setInput).not.toHaveBeenCalled();
    render({
      ...input,
      status: "ready",
      selectedModelId: "openai/gpt-4.1-mini",
    });
    state.form?.onSubmit?.({ preventDefault: vi.fn() } as never);
    expect(input.sendMessage).toHaveBeenCalledOnce();
  });
  it("blocks a stale pick when its credit substitute is also unavailable", () => {
    const selectedModelId = "anthropic/claude-haiku-4.5";
    state.unavailable.add("anthropic/claude-haiku-5.5");
    state.needsCredit.add("anthropic/claude-haiku-5.5");
    const input = props({ input: "draft", selectedModelId });
    render(input);
    expect(state.buttons.get("send-button")?.disabled).toBe(false);
    state.unavailable.add("openai/gpt-4.1-mini");
    expect(render(input)).toContain('data-testid="model-send-blocked"');
    expect(state.buttons.get("send-button")?.disabled).toBe(true);
  });
  it("renders a cooling model exactly once, disabled and with the reason outside provider groups", () => {
    const model = "groq/gpt-oss-20b";
    state.coolingDown.add(model);
    state.unavailable.add(model);
    const html = render(props());
    const [active, blocked] = html.split(
      '<section aria-label="النماذج غير المتاحة">'
    );
    expect(active).toContain("GPT-OSS 120B");
    expect(active).not.toContain("GPT-OSS 20B");
    expect(blocked).toContain("GPT-OSS 20B");
    expect(blocked).toContain("متوقف مؤقتًا");
    expect(blocked).toContain('data-selectable="false"');
    expect(blocked).toContain('disabled=""');
    expect(html.split(">GPT-OSS 20B<")).toHaveLength(2);
    const remembered = render(props({ selectedModelId: model }));
    expect(remembered).toContain("GPT-OSS 20B · غير متاح");
    expect(remembered).not.toContain('data-testid="model-substituted"');
  });
  it("names the guaranteed gateway substitute only for a saved credit-blocked selection", () => {
    const model = "anthropic/claude-haiku-5.5";
    state.needsCredit.add(model);
    state.unavailable.add(model);
    const html = render(
      props({ selectedModelId: "anthropic/claude-haiku-4.5" })
    );
    expect(html).toContain('data-testid="model-substituted"');
    expect(html).toContain("يُجيب GPT-4.1 Mini");
    expect(html).toContain("يتفعّل بعد شحن رصيد البوابة");
  });
  it("does not label unverified models ready and preserves legacy IDs", () => {
    state.ready = false;
    const html = render(props({ selectedModelId: "openai/gpt-5-mini" }));
    expect(html).toContain("اختيار بديل تلقائي");
    expect(html).not.toContain("GPT-4.1 Mini");
    expect(html).not.toContain("GPT-6 Luna");
    expect(html).toContain("جارٍ التحقق");
    expect(html).not.toContain("GPT-OSS 20B");
    expect(html).not.toContain("متاح ·");
  });

  it("leaves a saved Mini choice to the router while blocking explicit Luna", () => {
    state.unavailable.add("openai/gpt-6-luna");
    const html = render(
      props({ input: "draft", selectedModelId: "openai/gpt-5-mini" })
    );
    expect(html).toContain("اختيار بديل تلقائي");
    expect(html).not.toContain('data-testid="model-substituted"');
    expect(state.buttons.get("send-button")?.disabled).toBe(false);
    const explicit = render(
      props({ input: "draft", selectedModelId: "openai/gpt-6-luna" })
    );
    expect(explicit).toContain('data-testid="model-send-blocked"');
    expect(state.buttons.get("send-button")?.disabled).toBe(true);
  });
});
