import { type ComponentProps, createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requireTestValue } from "@/tests/helpers/require-test-value";

type ButtonProps = ComponentProps<"button"> & { "data-testid"?: string };
const m = vi.hoisted(() => ({
  draft: "Read my Drive",
  buttons: [] as ButtonProps[],
  deleteTrailingMessages: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: vi.fn(),
}));
vi.mock("@/app/(chat)/actions", () => ({
  deleteTrailingMessages: m.deleteTrailingMessages,
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    variant: _variant,
    ...props
  }: ButtonProps & { variant?: string }) => {
    m.buttons.push(props);
    return createElement("button", { type: "button", ...props });
  },
}));
vi.mock("@/components/ui/textarea", () => ({
  Textarea: (props: ComponentProps<"textarea">) =>
    createElement("textarea", props),
}));

import { MessageEditor } from "@/components/message-editor";
import {
  checkReturningConnection,
  rememberLastUserMessage,
  savePendingTask,
} from "@/lib/agent/pending-task";
import type { ChatMessage } from "@/lib/types";

const chatId = "editor-chat";
beforeEach(() => {
  vi.clearAllMocks();
  m.buttons = [];
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  vi.mocked(useState).mockImplementation(((initial?: unknown) => [
    typeof initial === "string" ? m.draft : initial,
    vi.fn(),
  ]) as typeof useState);
});
afterEach(() => vi.unstubAllGlobals());

it.each(["Read my Drive", "Read my Gmail"])(
  "the actual edit-send handler supersedes a pending OAuth request before its first await (%s)",
  async (draft) => {
    m.draft = draft;
    let finishDelete!: () => void;
    m.deleteTrailingMessages.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishDelete = resolve;
        })
    );
    let finishProbe!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finishProbe = resolve;
          })
      )
    );
    const message: ChatMessage = {
      id: "message-1",
      role: "user",
      parts: [{ type: "text", text: "Read my Gmail" }],
    };
    let messages = [message];
    const regenerate = vi.fn().mockResolvedValue(undefined);
    rememberLastUserMessage(chatId, "Read my Gmail", message.id);
    savePendingTask(chatId, "gmail");
    const checking = checkReturningConnection(chatId, "google_drive");

    renderToStaticMarkup(
      createElement(MessageEditor, {
        chatId,
        message,
        setMode: vi.fn(),
        setMessages: (next) => {
          messages = typeof next === "function" ? next(messages) : next;
        },
        regenerate,
      })
    );
    const send = m.buttons.find(
      (button) => button["data-testid"] === "message-editor-send-button"
    );
    expect(send).toBeDefined();
    const sending = requireTestValue(requireTestValue(send).onClick)(
      {} as Parameters<NonNullable<ButtonProps["onClick"]>>[0]
    );
    expect(m.deleteTrailingMessages).toHaveBeenCalledExactlyOnceWith({
      id: message.id,
    });

    finishProbe(
      Response.json({ providerId: "gmail", ok: true, state: "VERIFIED" })
    );
    expect(await checking).toMatchObject({
      verified: true,
      provider: "gmail",
      task: null,
    });
    expect(regenerate).not.toHaveBeenCalled();
    finishDelete();
    await sending;
    expect(messages[0].parts).toEqual([{ type: "text", text: draft }]);
    expect(regenerate).toHaveBeenCalledExactlyOnceWith();
    expect(savePendingTask(chatId, "google_drive")?.text).toBe(draft);
  }
);
