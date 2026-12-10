// Local-only contract fixture; no application route is committed.
"use client";
import type { ChatMessage, Attachment } from "@/lib/types";
import { useEffect, useState } from "react";
import { SWRConfig } from "swr";
import { Artifact } from "@/components/artifact";
import { SidebarProvider } from "@/components/ui/sidebar";
import {
  DataStreamProvider,
  useDataStream,
} from "@/components/data-stream-provider";
import { DataStreamHandler } from "@/components/data-stream-handler";
import { useArtifact } from "@/hooks/use-artifact";
function Fixture() {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const { setDataStream } = useDataStream();
  const { artifact } = useArtifact();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const send = async () => {};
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
        >
          Generate fixture
        </button>
        <button
          data-testid="finish"
          onClick={() => setDataStream([{ type: "data-finish", data: null }])}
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
        chatId="fixture-chat"
        input={input}
        setInput={setInput}
        status="ready"
        stop={send}
        attachments={attachments}
        setAttachments={setAttachments}
        messages={messages}
        setMessages={setMessages}
        votes={[]}
        sendMessage={send}
        regenerate={send}
        addToolApprovalResponse={send}
        isReadonly={true}
        selectedVisibilityType="private"
        selectedModelId="openai/gpt-4.1-mini"
        agentMode={false}
        onAgentModeChange={() => {}}
        onRetry={() => {}}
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
