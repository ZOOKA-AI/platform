import Link from "next/link";
import { redirect } from "next/navigation";

import { CodeRevisionEditor } from "@/components/code-revision-editor";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  codeRevisionInfo,
  verifiedCodeRevision,
} from "@/lib/chat/code-revision";
import { getDocumentById, listChatDocuments } from "@/lib/db/queries";
import { withTenantPage } from "@/lib/db/request-tenant";
import { listWorkspaceDocuments } from "@/lib/projects/documents";
import { uuidSchema } from "@/lib/validation/chat";

// Chat artifacts belong to their author. Project documents retain workspace visibility.
async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ artifact?: string }>;
}) {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  const artifact = uuidSchema.safeParse((await searchParams).artifact);
  const [documents, drafts, selected] = await Promise.all([
    listWorkspaceDocuments(context.organizationId),
    listChatDocuments(context.organizationId, context.user.id),
    artifact.success
      ? getDocumentById({
          id: artifact.data,
          organizationId: context.organizationId,
        })
      : undefined,
  ]);
  const current =
    selected?.userId === context.user.id &&
    selected.organizationId === context.organizationId &&
    selected.kind === "text"
      ? selected
      : null;

  const revision = current
    ? await verifiedCodeRevision(current.title, current.content ?? "")
    : null;
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <header className="mb-6">
        <p className="text-xs opacity-60">المستندات / Documents</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold">مستندات المساحة</h1>
          <Link className="text-sm underline" href="/workspace/quotes">
            متابعة عروض الأسعار
          </Link>
        </div>
      </header>

      {current ? (
        <section
          aria-labelledby="current-draft"
          className="mb-8 rounded-lg border p-5"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2
              className="text-xl font-semibold break-words"
              dir="auto"
              id="current-draft"
            >
              {revision?.name ?? current.title}
            </h2>
            <Link className="text-sm underline" href="/workspace/documents">
              إغلاق / Close
            </Link>
          </div>
          {revision ? (
            <CodeRevisionEditor
              digest={revision.digest}
              id={current.id}
              initial={current.content ?? ""}
              key={current.title + current.id}
              name={revision.name}
              origin={revision.origin}
              scope={{
                userId: context.user.id,
                organizationId: context.organizationId,
              }}
            />
          ) : (
            <article
              className="text-sm leading-7 break-words whitespace-pre-wrap"
              dir="auto"
            >
              {current.content}
            </article>
          )}
        </section>
      ) : null}
      <h2 className="mb-3 text-lg font-semibold">
        مستنداتي من المحادثات / My chat documents
      </h2>
      {drafts.length ? (
        <ul className="mb-8 divide-y rounded-lg border">
          {drafts.map((draft) => (
            <li
              className="flex flex-wrap items-center justify-between gap-3 p-4"
              key={draft.id}
            >
              <Link
                className="min-w-0 font-medium break-words underline-offset-4 hover:underline"
                dir="auto"
                href={`/workspace/documents?artifact=${draft.id}`}
                prefetch={false}
              >
                {codeRevisionInfo(draft.title)?.name ?? draft.title}
              </Link>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <time
                  className="opacity-70"
                  dateTime={draft.createdAt.toISOString()}
                >
                  {draft.createdAt.toLocaleString("ar-AE", {
                    timeZone: "Asia/Dubai",
                  })}
                </time>
                <a
                  className="underline"
                  href={`/api/document?id=${draft.id}&download=1`}
                >
                  تنزيل / Download
                </a>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-8 text-sm opacity-70">
          تظهر هنا مستنداتك النصية بعد حفظها في المحادثة.
        </p>
      )}

      <h2 className="mb-3 text-lg font-semibold">
        مستندات المشاريع / Project documents
      </h2>
      {documents.length === 0 ? (
        <Link
          className="inline-block rounded-md bg-[#2E86AB] px-4 py-2 text-sm font-medium text-white"
          href="/workspace/projects"
        >
          المشاريع / Projects
        </Link>
      ) : (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {documents.map((document) => (
            <li className="p-4" key={document.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  className="font-medium underline-offset-4 hover:underline"
                  href={`/workspace/documents/${document.id}`}
                >
                  {document.title}
                </Link>
                <span className="text-xs opacity-60">
                  {new Date(document.createdAt).toLocaleString("ar-AE")} ·{" "}
                  {document.bytes} حرف
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-3 text-xs opacity-70">
                <Link
                  href={`/workspace/projects?project=${document.projectId}`}
                >
                  المشروع / Project
                </Link>
                <a href={`/api/workspace/documents/${document.id}?download=1`}>
                  تنزيل / Download
                </a>
                {document.taskId ? (
                  <span>مهمة / Task {document.taskId.slice(0, 8)}</span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

export default withTenantPage(DocumentsPage);
