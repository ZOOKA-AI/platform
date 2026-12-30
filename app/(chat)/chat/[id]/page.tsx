import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { Chat } from "@/components/chat";
import { DataStreamHandler } from "@/components/data-stream-handler";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { getChatById, getMessagesByChatId } from "@/lib/db/queries";
import { withTenantPage } from "@/lib/db/request-tenant";
import { convertToUIMessages } from "@/lib/utils";

function PageImpl(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense
      fallback={
        <div
          className="text-muted-foreground flex h-dvh items-center justify-center"
          role="status"
        >
          <span dir="auto">جارٍ التحميل… / Loading…</span>
        </div>
      }
    >
      <TenantChatPage params={props.params} />
    </Suspense>
  );
}

async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  const { session } = context;
  const chat = await getChatById({
    id,
    organizationId: context.organizationId,
  });

  if (!chat || chat.deletedAt) {
    redirect("/");
  }

  const isReadonly = session.user?.id !== chat.userId;
  if (isReadonly && chat.visibility !== "public") {
    return notFound();
  }

  const messagesFromDb = await getMessagesByChatId({
    id,
    viewerId: context.user.id,
    organizationId: context.organizationId,
  });

  // Inspect the exact snapshot being sent, even if the owner edits or
  // deletes messages between the metadata reads.
  if (isReadonly) {
    const hasBrowserData = messagesFromDb.some(
      ({ parts }) =>
        !Array.isArray(parts) ||
        parts.some(
          (part) =>
            (typeof part?.type === "string" &&
              part.type.startsWith("tool-browser")) ||
            (typeof part?.toolName === "string" &&
              part.toolName.startsWith("browser"))
        )
    );
    if (hasBrowserData) {
      return notFound();
    }
    // Also catch a newly private chat or a binding with no saved result yet.
    const current = await getChatById({
      id,
      organizationId: context.organizationId,
    });
    if (current?.visibility !== "public") {
      return notFound();
    }
  }

  const uiMessages = convertToUIMessages(messagesFromDb);

  const cookieStore = await cookies();
  const chatModelFromCookie = cookieStore.get("chat-model");

  if (!chatModelFromCookie) {
    return (
      <>
        <Chat
          autoResume={true}
          id={chat.id}
          initialChatModel={DEFAULT_CHAT_MODEL}
          initialMessages={uiMessages}
          initialVisibilityType={chat.visibility}
          isReadonly={isReadonly}
        />
        <DataStreamHandler />
      </>
    );
  }

  return (
    <>
      <Chat
        autoResume={true}
        id={chat.id}
        initialChatModel={chatModelFromCookie.value}
        initialMessages={uiMessages}
        initialVisibilityType={chat.visibility}
        isReadonly={isReadonly}
      />
      <DataStreamHandler />
    </>
  );
}

// Scope the async reader itself: React renders its element after the shell returns.
const TenantChatPage = withTenantPage(ChatPage);

export default PageImpl;
