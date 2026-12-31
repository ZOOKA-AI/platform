"use client";
import type { UseChatHelpers } from "@ai-sdk/react";
import type { ToolUIPart } from "ai";
import { useState } from "react";
import { mergeRunReports, type RunReport } from "@/lib/ai/execution-status";
import { platformToolFromPart } from "@/lib/ai/platform-cards";
import { formatCompletedAssistantText } from "@/lib/assistant-response-text";
import type { Vote } from "@/lib/db/schema";
import type { ChatMessage } from "@/lib/types";
import { cn, sanitizeText } from "@/lib/utils";
import {
  ExpiredToolApproval,
  PlatformToolPart,
} from "./agent/platform-tool-part";
import { RunReportPanel } from "./agent/run-report";
import { TaskProgressCard } from "./agent/task-progress-card";
import { ToolExecutionCard } from "./agent/tool-execution-card";
import { ZookaAgentAvatar } from "./brand/zooka-agent-avatar";
import { ExecutionProgressCard } from "./chat/execution-progress-card";
import { useDataStream } from "./data-stream-provider";
import { DocumentToolResult } from "./document";
import { DocumentPreview } from "./document-preview";
import { MessageContent } from "./elements/message";
import { Response } from "./elements/response";
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "./elements/tool";
import { MessageActions } from "./message-actions";
import { MessageEditor } from "./message-editor";
import { MessageReasoning } from "./message-reasoning";
import { PreviewAttachment } from "./preview-attachment";
import { Weather } from "./weather";

const GITHUB_WRITE_TOOLS = new Set([
  "createGitHubIssue",
  "commentOnGitHubIssue",
  "commitGitHubFile",
  "createGitHubPullRequest",
]);

const PurePreviewMessage = ({
  addToolApprovalResponse,
  chatId,
  message,
  vote,
  isLoading,
  setMessages,
  regenerate,
  isReadonly,
  onRetryDraft,
  lang,
  isLatest,
  requiresScrollPadding: _requiresScrollPadding,
}: {
  addToolApprovalResponse: UseChatHelpers<ChatMessage>["addToolApprovalResponse"];
  chatId: string;
  message: ChatMessage;
  vote: Vote | undefined;
  isLoading: boolean;
  setMessages: UseChatHelpers<ChatMessage>["setMessages"];
  regenerate: UseChatHelpers<ChatMessage>["regenerate"];
  isReadonly: boolean;
  lang: "ar" | "en";
  isLatest: boolean;
  onRetryDraft?: (draft: string) => void;
  requiresScrollPadding: boolean;
}) => {
  const [mode, setMode] = useState<"view" | "edit">("view");

  // Every report in the message, not the first: after an approval the same message gets a
  // second report holding the execution the approval caused.
  const mergedReport = mergeRunReports(
    message.parts
      .filter((part) => part.type === "data-run-report")
      .map((part) => (part as unknown as { data: RunReport }).data)
  );
  const runReport = mergedReport
    ? { type: "data-run-report" as const, data: mergedReport }
    : undefined;

  const attachmentsFromMessage = message.parts.filter(
    (part) => part.type === "file"
  );

  useDataStream();
  const canRespondToApproval = isLatest && !isReadonly && !isLoading;

  return (
    <div
      className="group/message fade-in animate-in w-full duration-200"
      data-role={message.role}
      data-testid={`message-${message.role}`}
    >
      <div
        className={cn("flex w-full items-start gap-2 md:gap-3", {
          "justify-end": message.role === "user" && mode !== "edit",
          "justify-start": message.role === "assistant",
        })}
      >
        {message.role === "assistant" && (
          <ZookaAgentAvatar animated={false} className="-mt-1" size={32} />
        )}

        <div
          className={cn("flex flex-col", {
            "gap-2 md:gap-4": message.parts?.some(
              (p) => p.type === "text" && p.text?.trim()
            ),
            "w-full":
              (message.role === "assistant" &&
                (message.parts?.some(
                  (p) => p.type === "text" && p.text?.trim()
                ) ||
                  message.parts?.some((p) => p.type.startsWith("tool-")))) ||
              mode === "edit",
            "max-w-[calc(100%-2.5rem)] sm:max-w-[min(fit-content,80%)]":
              message.role === "user" && mode !== "edit",
          })}
        >
          {attachmentsFromMessage.length > 0 && (
            <div
              className="flex flex-row justify-end gap-2"
              data-testid={"message-attachments"}
            >
              {attachmentsFromMessage.map((attachment) => (
                <PreviewAttachment
                  attachment={{
                    name: attachment.filename ?? "file",
                    contentType: attachment.mediaType,
                    url: attachment.url,
                  }}
                  key={attachment.url}
                />
              ))}
            </div>
          )}

          {message.parts?.map((part, index) => {
            const { type } = part;
            const key = `message-${message.id}-part-${index}`;

            const platformTool = platformToolFromPart(part);
            if (platformTool) {
              return message.role === "assistant" ? (
                <PlatformToolPart
                  approvalExpired={!isLatest}
                  isLoading={isLoading}
                  isReadonly={!canRespondToApproval}
                  key={key}
                  lang={lang}
                  name={platformTool}
                  part={part as Parameters<typeof PlatformToolPart>[0]["part"]}
                  respond={addToolApprovalResponse}
                />
              ) : null;
            }

            if (
              message.role === "assistant" &&
              !isLatest &&
              (type.startsWith("tool-") || type === "dynamic-tool") &&
              "state" in part &&
              part.state === "approval-requested"
            ) {
              return <ExpiredToolApproval key={key} lang={lang} />;
            }

            if (type === "reasoning") {
              const hasContent = part.text?.trim().length > 0;
              if (hasContent) {
                const isStreaming =
                  "state" in part && part.state === "streaming";
                return (
                  <MessageReasoning
                    isLoading={isLoading || isStreaming}
                    key={key}
                    reasoning={part.text}
                  />
                );
              }
            }

            if (type === "text") {
              if (mode === "view") {
                let text = part.text;
                if (
                  message.role === "assistant" &&
                  !isLoading &&
                  part.state !== "streaming"
                ) {
                  const previousPart = message.parts[index - 1];
                  text = formatCompletedAssistantText(
                    text,
                    previousPart?.type === "text"
                      ? previousPart.text
                      : undefined
                  );
                  if (!text.trim()) {
                    return null;
                  }
                }

                return (
                  <div key={key}>
                    <MessageContent
                      className={cn({
                        "w-fit rounded-2xl px-3 py-2 text-right wrap-break-word text-white":
                          message.role === "user",
                        "bg-transparent px-0 py-0 text-left":
                          message.role === "assistant",
                      })}
                      data-testid="message-content"
                      style={
                        message.role === "user"
                          ? { backgroundColor: "#006cff" }
                          : undefined
                      }
                    >
                      <Response>{sanitizeText(text)}</Response>
                    </MessageContent>
                  </div>
                );
              }

              if (mode === "edit") {
                return (
                  <div
                    className="flex w-full flex-row items-start gap-3"
                    key={key}
                  >
                    <div className="size-8" />
                    <div className="min-w-0 flex-1">
                      <MessageEditor
                        chatId={chatId}
                        key={message.id}
                        message={message}
                        regenerate={regenerate}
                        setMessages={setMessages}
                        setMode={setMode}
                      />
                    </div>
                  </div>
                );
              }
            }

            if (type === "tool-generateImage") {
              const { toolCallId, state } = part;
              if (state === "input-available" || state === "input-streaming") {
                return (
                  <p
                    className="text-muted-foreground animate-pulse text-sm"
                    data-testid="image-generating"
                    key={toolCallId}
                  >
                    جارٍ توليد الصورة…
                  </p>
                );
              }
              if (state !== "output-available") {
                return null;
              }
              const output = part.output as {
                url?: string;
                error?: string;
                upgradeUrl?: string;
                provider?: string;
              };
              if (!output.url) {
                return (
                  <p
                    className="text-muted-foreground text-sm"
                    data-testid="image-refused"
                    key={toolCallId}
                  >
                    {output.error}{" "}
                    {output.upgradeUrl ? (
                      <a
                        className="text-primary font-medium underline"
                        href={output.upgradeUrl}
                      >
                        عرض الخطط
                      </a>
                    ) : null}
                  </p>
                );
              }
              return (
                <figure
                  className="flex max-w-md flex-col gap-1"
                  data-testid="generated-image"
                  key={toolCallId}
                >
                  <a href={output.url} rel="noopener" target="_blank">
                    {/* biome-ignore lint/performance/noImgElement: private same-origin file, not optimizable */}
                    <img
                      alt="صورة مولّدة"
                      className="h-auto w-full rounded-lg border"
                      height={512}
                      src={output.url}
                      width={512}
                    />
                  </a>
                  <figcaption className="text-muted-foreground text-xs">
                    <a className="underline" download href={output.url}>
                      تنزيل
                    </a>
                  </figcaption>
                </figure>
              );
            }

            if (type === "tool-searchWeb") {
              const { toolCallId, state } = part;
              if (state !== "output-available") {
                return null;
              }
              if ("error" in part.output) {
                const output = part.output as {
                  error: string;
                  reason?: string;
                  upgradeUrl?: string;
                };
                // A plan limit is not a fault: muted text plus the upgrade
                // link instead of the red error style.
                if (output.upgradeUrl) {
                  return (
                    <p
                      className="text-muted-foreground text-sm"
                      data-testid="search-upgrade"
                      key={toolCallId}
                    >
                      {output.error}{" "}
                      <a
                        className="text-primary font-medium underline"
                        href={output.upgradeUrl}
                      >
                        عرض الخطط
                      </a>
                    </p>
                  );
                }
                return (
                  <p className="text-destructive text-sm" key={toolCallId}>
                    {output.error}
                  </p>
                );
              }
              // Sources are supporting evidence, not the answer: a compact,
              // collapsed list (title + domain) instead of dumping every
              // snippet above the reply.
              const results = part.output.results;
              const domainOf = (url: string) => {
                try {
                  return new URL(url).hostname.replace(/^www\./, "");
                } catch {
                  return url;
                }
              };
              return (
                <details
                  aria-label="Web search sources"
                  className="group rounded-lg border px-3 py-2 text-sm"
                  data-testid="search-sources"
                  key={toolCallId}
                >
                  <summary className="text-muted-foreground cursor-pointer select-none">
                    مصادر البحث ({results.length})
                    <span className="ms-2 text-xs">
                      {results
                        .slice(0, 3)
                        .map((result) => domainOf(result.url))
                        .join(" · ")}
                    </span>
                  </summary>
                  <ol className="mt-2 flex flex-col gap-2">
                    {results.map((result, index) => (
                      <li key={result.url}>
                        <a
                          className="text-primary font-medium underline"
                          href={result.url}
                          rel="noopener noreferrer"
                          target="_blank"
                        >
                          [{index + 1}] {result.title}
                        </a>
                        <span
                          className="text-muted-foreground ms-2 text-xs"
                          dir="ltr"
                        >
                          {domainOf(result.url)}
                        </span>
                        <p className="text-muted-foreground line-clamp-2 text-xs">
                          {result.content}
                        </p>
                      </li>
                    ))}
                  </ol>
                </details>
              );
            }

            if (type === "tool-searchGoogleDrive") {
              const { toolCallId, state } = part;
              if (state !== "output-available") {
                return (
                  <Tool defaultOpen={true} key={toolCallId}>
                    <ToolHeader state={state} type="tool-searchGoogleDrive" />
                  </Tool>
                );
              }
              if ("error" in part.output) {
                return (
                  <p className="text-destructive text-sm" key={toolCallId}>
                    {part.output.error}
                  </p>
                );
              }
              return (
                <section
                  aria-label="Google Drive search results"
                  className="rounded-lg border p-3"
                  key={toolCallId}
                >
                  <h3 className="mb-2 text-sm font-medium">
                    Google Drive results
                  </h3>
                  {part.output.files.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                      No matching files were returned.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {part.output.files.map((file) => (
                        <li className="text-sm" key={file.id}>
                          {file.webViewLink ? (
                            <a
                              className="text-primary font-medium underline"
                              href={file.webViewLink}
                              rel="noopener noreferrer"
                              target="_blank"
                            >
                              {file.name}
                            </a>
                          ) : (
                            <span className="font-medium">{file.name}</span>
                          )}
                          <p className="text-muted-foreground">
                            {file.mimeType}
                            {file.modifiedTime ? ` · ${file.modifiedTime}` : ""}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-muted-foreground mt-2 text-xs">
                    {part.output.warning}
                  </p>
                </section>
              );
            }

            if (type === "tool-readGoogleDriveFile") {
              const { toolCallId, state } = part;
              if (state !== "output-available") {
                return (
                  <Tool defaultOpen={true} key={toolCallId}>
                    <ToolHeader state={state} type="tool-readGoogleDriveFile" />
                  </Tool>
                );
              }
              if ("error" in part.output) {
                return (
                  <p className="text-destructive text-sm" key={toolCallId}>
                    {part.output.error}
                  </p>
                );
              }
              return (
                <section
                  aria-label="Google Drive file contents"
                  className="rounded-lg border p-3"
                  key={toolCallId}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-medium">
                      {part.output.webViewLink ? (
                        <a
                          className="text-primary underline"
                          href={part.output.webViewLink}
                          rel="noopener noreferrer"
                          target="_blank"
                        >
                          {part.output.fileName}
                        </a>
                      ) : (
                        part.output.fileName
                      )}
                    </h3>
                    <span className="text-muted-foreground text-xs">
                      {part.output.mimeType}
                    </span>
                  </div>
                  <pre className="mt-2 max-h-80 overflow-auto text-sm break-words whitespace-pre-wrap">
                    {part.output.content}
                  </pre>
                  {part.output.truncated && (
                    <p className="text-muted-foreground mt-2 text-xs">
                      File content was truncated.
                    </p>
                  )}
                  <p className="text-muted-foreground mt-2 text-xs">
                    {part.output.warning}
                  </p>
                </section>
              );
            }

            // GitHub write tools need explicit approval; the generic card
            // below is the only place the user can allow or deny them.
            if (
              typeof type === "string" &&
              type.startsWith("tool-") &&
              GITHUB_WRITE_TOOLS.has(type.slice("tool-".length))
            ) {
              const githubPart = part as unknown as {
                toolCallId: string;
                state: ToolUIPart["state"];
                input?: unknown;
                output?: unknown;
                approval?: { id: string; approved?: boolean };
              };
              const approvalId = githubPart.approval?.id;
              const isDenied =
                githubPart.state === "output-denied" ||
                (githubPart.state === "approval-responded" &&
                  githubPart.approval?.approved === false);
              const toolType = type as ToolUIPart["type"];
              return (
                <div
                  className="w-[min(100%,450px)]"
                  key={githubPart.toolCallId}
                >
                  <Tool className="w-full" defaultOpen={true}>
                    <ToolHeader state={githubPart.state} type={toolType} />
                    <ToolContent>
                      {githubPart.input !== undefined && (
                        <ToolInput input={githubPart.input as never} />
                      )}
                      {githubPart.state === "approval-requested" &&
                        canRespondToApproval &&
                        approvalId && (
                          <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
                            <button
                              className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md px-3 py-1.5 text-sm transition-colors"
                              onClick={() => {
                                addToolApprovalResponse({
                                  id: approvalId,
                                  approved: false,
                                  reason: "User denied GitHub action",
                                });
                              }}
                              type="button"
                            >
                              Deny
                            </button>
                            <button
                              className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-1.5 text-sm transition-colors"
                              onClick={() => {
                                addToolApprovalResponse({
                                  id: approvalId,
                                  approved: true,
                                });
                              }}
                              type="button"
                            >
                              Allow
                            </button>
                          </div>
                        )}
                      {isDenied && (
                        <p className="text-muted-foreground px-4 py-3 text-sm">
                          Denied. Nothing was changed on GitHub.
                        </p>
                      )}
                      {githubPart.state === "output-available" && (
                        <ToolOutput
                          errorText={undefined}
                          output={
                            <pre className="p-3 whitespace-pre-wrap">
                              {JSON.stringify(githubPart.output, null, 2)}
                            </pre>
                          }
                        />
                      )}
                    </ToolContent>
                  </Tool>
                </div>
              );
            }

            // Commander tasks render their real stage, not a toast that disappears. The
            // card reads the same endpoint as the Commander panel, so a task cannot look
            // finished here while it is still queued there.
            // Compared through a string, not against the part-type union: the Commander
            // tools are assembled in the chat route and are not part of that generated
            // union, so a literal comparison is both a type error and a stale assumption.
            const commanderTool = type.slice("tool-".length);
            if (
              commanderTool === "createExecutionTask" ||
              commanderTool === "getExecutionStatus"
            ) {
              // Narrowed by hand: the part union above does not contain these tools, so
              // the fields have to be described here rather than read off `part`.
              const toolPart = part as {
                toolCallId: string;
                state: string;
                output?: { taskId?: string };
              };
              const { toolCallId, state } = toolPart;
              const taskId = toolPart.output?.taskId;
              if (state === "output-available" && taskId) {
                return (
                  <div className="w-[min(100%,450px)]" key={toolCallId}>
                    <ExecutionProgressCard taskId={taskId} />
                  </div>
                );
              }
            }

            if (type === "tool-getWeather") {
              const { toolCallId, state } = part;
              const approvalId = (part as { approval?: { id: string } })
                .approval?.id;
              const isDenied =
                state === "output-denied" ||
                (state === "approval-responded" &&
                  (part as { approval?: { approved?: boolean } }).approval
                    ?.approved === false);
              const widthClass = "w-[min(100%,450px)]";

              if (state === "output-available") {
                return (
                  <div className={widthClass} key={toolCallId}>
                    <Weather weatherAtLocation={part.output} />
                  </div>
                );
              }

              if (isDenied) {
                return (
                  <div className={widthClass} key={toolCallId}>
                    <Tool className="w-full" defaultOpen={true}>
                      <ToolHeader
                        state="output-denied"
                        type="tool-getWeather"
                      />
                      <ToolContent>
                        <div className="text-muted-foreground px-4 py-3 text-sm">
                          Weather lookup was denied.
                        </div>
                      </ToolContent>
                    </Tool>
                  </div>
                );
              }

              if (state === "approval-responded") {
                return (
                  <div className={widthClass} key={toolCallId}>
                    <Tool className="w-full" defaultOpen={true}>
                      <ToolHeader state={state} type="tool-getWeather" />
                      <ToolContent>
                        <ToolInput input={part.input} />
                      </ToolContent>
                    </Tool>
                  </div>
                );
              }

              return (
                <div className={widthClass} key={toolCallId}>
                  <Tool className="w-full" defaultOpen={true}>
                    <ToolHeader state={state} type="tool-getWeather" />
                    <ToolContent>
                      {(state === "input-available" ||
                        state === "approval-requested") && (
                        <ToolInput input={part.input} />
                      )}
                      {state === "approval-requested" &&
                        canRespondToApproval &&
                        approvalId && (
                          <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
                            <button
                              className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md px-3 py-1.5 text-sm transition-colors"
                              onClick={() => {
                                addToolApprovalResponse({
                                  id: approvalId,
                                  approved: false,
                                  reason: "User denied weather lookup",
                                });
                              }}
                              type="button"
                            >
                              Deny
                            </button>
                            <button
                              className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-1.5 text-sm transition-colors"
                              onClick={() => {
                                addToolApprovalResponse({
                                  id: approvalId,
                                  approved: true,
                                });
                              }}
                              type="button"
                            >
                              Allow
                            </button>
                          </div>
                        )}
                    </ToolContent>
                  </Tool>
                </div>
              );
            }

            if (type === "tool-createDocument") {
              const { toolCallId } = part;

              if (part.output && "error" in part.output) {
                return (
                  <div
                    className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-500 dark:bg-red-950/50"
                    key={toolCallId}
                  >
                    Error creating document: {String(part.output.error)}
                  </div>
                );
              }

              return (
                <DocumentPreview
                  isReadonly={isReadonly}
                  key={toolCallId}
                  result={part.output}
                />
              );
            }

            if (type === "tool-updateDocument") {
              const { toolCallId } = part;
              if (
                part.state === "approval-requested" ||
                part.state === "approval-responded" ||
                part.state === "output-denied" ||
                part.state === "output-error"
              ) {
                return (
                  <div className="space-y-2" key={toolCallId}>
                    <p className="text-sm break-words" dir="auto">
                      {part.input?.description}
                    </p>
                    <ToolExecutionCard
                      addToolApprovalResponse={addToolApprovalResponse}
                      chatId={chatId}
                      isReadonly={isReadonly}
                      ledger={runReport?.data.executions}
                      part={part}
                    />
                  </div>
                );
              }

              if (part.output && "error" in part.output) {
                return (
                  <div
                    className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-500 dark:bg-red-950/50"
                    key={toolCallId}
                  >
                    Error updating document: {String(part.output.error)}
                  </div>
                );
              }

              return (
                <div className="relative" key={toolCallId}>
                  <DocumentPreview
                    args={{ ...part.output, isUpdate: true }}
                    isReadonly={isReadonly}
                    result={part.output}
                  />
                </div>
              );
            }

            if (type === "tool-requestSuggestions") {
              const { toolCallId, state } = part;

              return (
                <Tool defaultOpen={true} key={toolCallId}>
                  <ToolHeader state={state} type="tool-requestSuggestions" />
                  <ToolContent>
                    {state === "input-available" && (
                      <ToolInput input={part.input} />
                    )}
                    {state === "output-available" && (
                      <ToolOutput
                        errorText={undefined}
                        output={
                          "error" in part.output ? (
                            <div className="rounded border p-2 text-red-500">
                              Error: {String(part.output.error)}
                            </div>
                          ) : (
                            <DocumentToolResult
                              isReadonly={isReadonly}
                              result={part.output}
                              type="request-suggestions"
                            />
                          )
                        }
                      />
                    )}
                  </ToolContent>
                </Tool>
              );
            }

            if ((type as string) === "tool-showTaskProgress") {
              const planPart = part as {
                state?: string;
                output?: unknown;
                toolCallId?: string;
              };
              if (
                planPart.state === "output-available" &&
                planPart.output &&
                typeof planPart.output === "object"
              ) {
                return (
                  <TaskProgressCard
                    key={planPart.toolCallId ?? `plan-${index}`}
                    output={
                      planPart.output as Parameters<
                        typeof TaskProgressCard
                      >[0]["output"]
                    }
                  />
                );
              }
            }

            if (typeof type === "string" && type.startsWith("tool-")) {
              return (
                <ToolExecutionCard
                  addToolApprovalResponse={addToolApprovalResponse}
                  chatId={chatId}
                  isReadonly={isReadonly}
                  key={
                    (part as { toolCallId?: string }).toolCallId ??
                    `tool-${index}`
                  }
                  ledger={runReport?.data.executions}
                  part={part as never}
                />
              );
            }

            return null;
          })}

          {message.role === "assistant" && runReport && (
            <RunReportPanel
              onRetryDraft={onRetryDraft}
              report={runReport.data}
            />
          )}

          {!isReadonly && (
            <MessageActions
              chatId={chatId}
              isLoading={isLoading}
              key={`action-${message.id}`}
              message={message}
              setMode={setMode}
              vote={vote}
            />
          )}
        </div>
      </div>
    </div>
  );
};

export const PreviewMessage = PurePreviewMessage;

export const ThinkingMessage = () => {
  return (
    <div
      className="group/message fade-in animate-in w-full duration-300"
      data-role="assistant"
      data-testid="message-assistant-loading"
    >
      <div className="flex items-start justify-start gap-3">
        {/* Larger while working, so "ZOOKA AGENT" on the sheet can be read. */}
        <ZookaAgentAvatar className="-mt-2" size={44} />

        <div className="flex w-full flex-col gap-2 md:gap-4">
          <div className="text-muted-foreground flex items-center gap-1 p-0 text-sm">
            <span className="animate-pulse">Thinking</span>
            <span className="inline-flex">
              <span className="animate-bounce [animation-delay:0ms]">.</span>
              <span className="animate-bounce [animation-delay:150ms]">.</span>
              <span className="animate-bounce [animation-delay:300ms]">.</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
