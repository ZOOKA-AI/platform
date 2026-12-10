import { cookies } from "next/headers";
import { withTenantPage } from "@/lib/db/request-tenant";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { Chat } from "@/components/chat";
import { DataStreamHandler } from "@/components/data-stream-handler";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { getChatById, getMessagesByChatId } from "@/lib/db/queries";
import { convertToUIMessages } from "@/lib/utils";

function PageImpl(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense
      fallback={
        <div
          className="flex h-dvh items-center justify-center text-muted-foreground"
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

  if (chat.visibility === "private") {
    if (!session.user) {
      return notFound();
    }

    if (session.user.id !== chat.userId) {
      return notFound();
    }
  }

  const messagesFromDb = await getMessagesByChatId({
    id,
    viewerId: context.user.id,
    organizationId: context.organizationId,
  });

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
          isReadonly={session?.user?.id !== chat.userId}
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
        isReadonly={session?.user?.id !== chat.userId}
      />
      <DataStreamHandler />
    </>
  );
}

// Scope the async reader itself: React renders its element after the shell returns.
const TenantChatPage = withTenantPage(ChatPage);

export default PageImpl;
