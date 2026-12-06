"use client";
import { useEffect, useState } from "react";
import { BillingProvider } from "@/components/billing-provider";
import { MultimodalInput } from "@/components/multimodal-input";
import type { Lang } from "@/lib/i18n";
import type { Attachment, ChatMessage } from "@/lib/types";

export default function Check() {
  const [sent, setSent] = useState(0);
  const [lang, setLang] = useState<Lang>("ar");
  const [canUseAgentMode, setCanUseAgentMode] = useState(true);
  const [agentMode, setAgentMode] = useState(false);
  const [model, setModel] = useState("openai/gpt-4.1-mini");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setLang(params.get("lang") === "en" ? "en" : "ar");
    setCanUseAgentMode(params.get("plan") !== "free");
  }, []);

  return (
    <BillingProvider
      value={{
        agentRunsRemaining: 25,
        canManageBilling: false,
        canUseAgentMode,
        hasAgentPlan: canUseAgentMode,
        isGuest: false,
        isSubscribed: canUseAgentMode,
        lang,
        organizationId: null,
      }}
    >
      <main className="flex h-dvh min-w-0 flex-col" dir={lang === "ar" ? "rtl" : "ltr"} lang={lang}>
        <div className="min-h-0 flex-1 overflow-auto" />
        <div className="mx-auto w-full max-w-4xl shrink-0 px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <MultimodalInput
            agentMode={agentMode}
            attachments={attachments}
            chatId="composer-fixture"
            input={input}
            messages={messages}
            onAgentModeChange={setAgentMode}
            onModelChange={setModel}
            onRetry={() => undefined}
            selectedModelId={model}
            selectedVisibilityType="private"
            sendMessage={async () => { setSent((count) => count + 1); }}
            setAttachments={setAttachments}
            setInput={setInput}
            setMessages={setMessages}
            status="ready"
            stop={() => undefined}
          />
          <output className="sr-only" data-testid="sent">{sent}</output>
        </div>
      </main>
    </BillingProvider>
  );
}
