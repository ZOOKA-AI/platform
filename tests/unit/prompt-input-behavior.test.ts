import {
  type ChangeEvent as ReactChangeEvent,
  type ComponentProps as ReactComponentProps,
  createRef as ReactCreateRef,
  type EffectCallback as ReactEffectCallback,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement as ReactReactElement,
  type RefCallback as ReactRefCallback,
  useEffect as ReactUseEffect,
  useLayoutEffect as ReactUseLayoutEffect,
  useRef as ReactUseRef,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PromptInputTextarea } from "@/components/elements/prompt-input";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useRef: vi.fn(),
    useCallback: vi.fn((callback) => callback),
    useLayoutEffect: vi.fn(),
    useEffect: vi.fn(),
  };
});

type FieldProps = ReactComponentProps<typeof PromptInputTextarea>;
type FieldElement = ReactReactElement<ReactComponentProps<"textarea">>;
let effects: ReactEffectCallback[];
let mounted: ReturnType<typeof fieldNode>;
let widthObserver: (() => void) | undefined;
let disconnect: ReturnType<typeof vi.fn>;
const computed = {
  borderTopWidth: "1px",
  borderBottomWidth: "1px",
  paddingTop: "12px",
  paddingBottom: "12px",
  lineHeight: "24px",
  fontSize: "16px",
  minHeight: "52px",
  maxHeight: "150px",
};

function fieldNode() {
  return {
    value: "",
    scrollHeight: 48,
    clientWidth: 300,
    style: { height: "" },
    form: {
      querySelector: vi.fn<() => { disabled: boolean } | null>(() => ({
        disabled: false,
      })),
      requestSubmit: vi.fn(),
    },
  };
}

function renderField(props: FieldProps = {}) {
  effects = [];
  const field = PromptInputTextarea(props) as FieldElement;
  const ref = field.props.ref as ReactRefCallback<HTMLTextAreaElement>;
  ref(mounted as unknown as HTMLTextAreaElement);
  for (const effect of effects) {
    effect();
  }
  return field;
}

function key(
  field: FieldElement,
  overrides: Partial<ReactKeyboardEvent<HTMLTextAreaElement>> = {}
) {
  const event = {
    key: "Enter",
    shiftKey: false,
    defaultPrevented: false,
    nativeEvent: { isComposing: false },
    currentTarget: mounted,
    preventDefault: vi.fn(),
    ...overrides,
  };
  field.props.onKeyDown?.(
    event as unknown as ReactKeyboardEvent<HTMLTextAreaElement>
  );
  return event;
}

beforeEach(() => {
  mounted = fieldNode();
  effects = [];
  widthObserver = undefined;
  disconnect = vi.fn();
  computed.minHeight = "52px";
  computed.maxHeight = "150px";
  vi.mocked(ReactUseRef).mockReturnValue({ current: mounted });
  vi.mocked(ReactUseLayoutEffect).mockImplementation((effect) => {
    effects.push(effect);
  });
  vi.mocked(ReactUseEffect).mockImplementation((effect) => {
    effects.push(effect);
  });
  vi.stubGlobal("window", {
    getComputedStyle: vi.fn(() => computed),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        widthObserver = callback;
      }
      observe = vi.fn();
      disconnect = disconnect;
    }
  );
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

// Hook-boundary regression: measured browser geometry is supplied explicitly.
// Real RTL/LTR layout and device keyboard verification remain browser checks.
describe("bounded prompt field", () => {
  it("honors its public height bounds instead of the base textarea's 80px minimum", () => {
    const field = renderField({ minHeight: 52, maxHeight: 224 });
    expect(field.props.style).toMatchObject({ minHeight: 52, maxHeight: 224 });
    expect(mounted.style.height).toBe("52px");
  });

  it("grows for a restored draft, clamps to the viewport cap, and shrinks after clearing", () => {
    mounted.value = "سطر طويل\n".repeat(30);
    mounted.scrollHeight = 744;
    renderField({ value: mounted.value, minHeight: 52, maxHeight: 224 });
    expect(mounted.style.height).toBe("150px");
    mounted.value = "";
    mounted.scrollHeight = 48;
    renderField({ value: "", minHeight: 52, maxHeight: 224 });
    expect(mounted.style.height).toBe("52px");
  });

  it("reflows when its pane narrows, without looping on its own height changes", () => {
    mounted.scrollHeight = 70;
    renderField();
    expect(mounted.style.height).toBe("72px");
    mounted.scrollHeight = 120;
    widthObserver?.();
    expect(mounted.style.height).toBe("72px");
    mounted.clientWidth = 180;
    widthObserver?.();
    expect(mounted.style.height).toBe("122px");
  });

  it("keeps fixed height when auto-resize is disabled", () => {
    mounted.style.height = "88px";
    mounted.scrollHeight = 500;
    renderField({ disableAutoResize: true });
    expect(mounted.style.height).toBe("88px");
    expect(window.getComputedStyle).not.toHaveBeenCalled();
  });

  it("can grow by explicit lines only and retains the caller's change handler", () => {
    mounted.value = "سطر أول\nسطر ثان";
    mounted.scrollHeight = 300;
    const onChange = vi.fn();
    const field = renderField({ resizeOnNewLinesOnly: true, onChange });
    expect(mounted.style.height).toBe("74px");
    const event = {
      target: mounted,
    } as unknown as ReactChangeEvent<HTMLTextAreaElement>;
    field.props.onChange?.(event);
    expect(onChange).toHaveBeenCalledWith(event);
  });

  it("forwards the ref and releases width/viewport listeners on unmount", () => {
    const ref = ReactCreateRef<HTMLTextAreaElement>();
    renderField({ ref });
    expect(ref.current).toBe(mounted);
    const cleanup = effects.at(-1)?.();
    expect(typeof cleanup).toBe("function");
    if (typeof cleanup === "function") {
      cleanup();
    }
    expect(disconnect).toHaveBeenCalled();
    expect(window.removeEventListener).toHaveBeenCalledWith(
      "resize",
      expect.any(Function)
    );
  });
});

describe("prompt keyboard behavior", () => {
  it("submits Enter only when the submit action is available", () => {
    const field = renderField();
    const event = key(field);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(mounted.form.requestSubmit).toHaveBeenCalledOnce();
    mounted.form.requestSubmit.mockClear();
    mounted.form.querySelector.mockReturnValue({ disabled: true });
    key(field);
    expect(mounted.form.requestSubmit).not.toHaveBeenCalled();
    mounted.form.querySelector.mockReturnValue(null);
    key(field);
    expect(mounted.form.requestSubmit).not.toHaveBeenCalled();
  });

  it("preserves Shift+Enter and IME composition without accidental submission", () => {
    const field = renderField();
    expect(
      key(field, { shiftKey: true }).preventDefault
    ).not.toHaveBeenCalled();
    const composing = { isComposing: true } as KeyboardEvent;
    expect(
      key(field, { nativeEvent: composing }).preventDefault
    ).not.toHaveBeenCalled();
    expect(mounted.form.requestSubmit).not.toHaveBeenCalled();
  });

  it("honors a caller's prevented keyboard action", () => {
    const onKeyDown = vi.fn();
    const field = renderField({ onKeyDown });
    key(field, { defaultPrevented: true });
    expect(onKeyDown).toHaveBeenCalledOnce();
    expect(mounted.form.requestSubmit).not.toHaveBeenCalled();
  });
});
