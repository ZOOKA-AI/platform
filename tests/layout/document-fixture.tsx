// Local-only contract fixture; no application route is committed.
"use client";
import { useEffect, useState } from "react";
import { SWRConfig } from "swr";
import { Artifact } from "@/components/artifact";
import { DataStreamHandler } from "@/components/data-stream-handler";
import {
  DataStreamProvider,
  useDataStream,
} from "@/components/data-stream-provider";
import { SidebarProvider } from "@/components/ui/sidebar";
import { useArtifact } from "@/hooks/use-artifact";
import type { Attachment, ChatMessage } from "@/lib/types";

function Fixture() {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const { setDataStream } = useDataStream();
  const { artifact } = useArtifact();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const send = async () => undefined;
  return (
    <>
      <main
        data-testid={
          ready ? "document-fixture-ready" : "document-fixture-loading"
        }
      >
        <button
          data-testid="chat-action"
          onClick={() => setInput("chat works")}
          type="button"
        >
          Chat remains reachable
        </button>
        <output data-testid="chat-state">{input}</output>
        <button
          data-testid="generate"
          onClick={() =>
            setDataStream([
              { type: "data-kind", data: "text" },
              { type: "data-id", data: "33333333-3333-4333-8333-333333333333" },
              { type: "data-title", data: "تقرير اختبار" },
              { type: "data-clear", data: null },
              {
                type: "data-textDelta",
                data: "# مرحبا\n\n**محتوى المستند محفوظ للاختبار.**\n\n`QA-INLINE-CODE`\n\n```text\nQA-FENCED-CODE\n```",
              },
            ])
          }
          type="button"
        >
          Generate fixture
        </button>
        <button
          data-testid="finish"
          onClick={() => setDataStream([{ type: "data-finish", data: null }])}
          type="button"
        >
          Finish fixture
        </button>
        <output data-testid="artifact-state">
          {JSON.stringify({
            content: artifact.content,
            status: artifact.status,
            visible: artifact.isVisible,
            error: artifact.error,
          })}
        </output>
      </main>
      <DataStreamHandler />
      <Artifact
        addToolApprovalResponse={send}
        agentMode={false}
        attachments={attachments}
        chatId="fixture-chat"
        input={input}
        isReadonly={true}
        messages={messages}
        onAgentModeChange={() => undefined}
        onRetry={() => undefined}
        regenerate={send}
        selectedModelId="openai/gpt-4.1-mini"
        selectedVisibilityType="private"
        sendMessage={send}
        setAttachments={setAttachments}
        setInput={setInput}
        setMessages={setMessages}
        status="ready"
        stop={send}
        votes={[]}
      />
    </>
  );
}
export default function Page() {
  return (
    <SWRConfig value={{ provider: () => new Map() }}>
      <SidebarProvider>
        <DataStreamProvider>
          <Fixture />
        </DataStreamProvider>
      </SidebarProvider>
    </SWRConfig>
  );
}
