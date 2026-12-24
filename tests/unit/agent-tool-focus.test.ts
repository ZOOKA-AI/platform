import { describe, expect, it } from "vitest";

import { detectFamilies, focusToolNames } from "@/lib/ai/tools/focus";

/**
 * Production 2026-11-29: a request naming Vercel + GitHub + n8n returned a fill-in-the-blank
 * template with zero tool calls, while single-connector requests on the same model worked.
 * These tests pin the narrowing rule that fixes it, and pin both halves of the trade-off:
 * connector families the message did not name are removed, and the general work tools a
 * multi-connector request may still need (a document, a web lookup, a saved fact, the plan card,
 * the connector probes) are never removed.
 */
const ALL = [
  "listGitHubRepos",
  "readGitHubFile",
  "createGitHubIssue",
  "listVercelProjects",
  "listN8nWorkflows",
  "runN8nWorkflow",
  "listGoogleDriveFiles",
  "searchGoogleDrive",
  "getGmailAccount",
  "searchGmail",
  "sendGmailMessage",
  "listCalendarEvents",
  "readInstagramMedia",
  "publishToInstagram",
  "browserNavigate",
  "searchWeb",
  "createDocument",
  "saveMemory",
  "testConnectorConnection",
  "showTaskProgress",
  "listConnectorMatrix",
  "listIntegrationCatalog",
  "describeConnector",
  "readPlatformSections",
  "load_skill",
];

describe("detectFamilies", () => {
  it("detects the three families in the request that failed in production", () => {
    const text =
      "راجع حالة مشاريعي (قراءة فقط): آخر نشر لكل مشروع في Vercel، وأول 5 مستودعات في GitHub، وworkflows المعطّلة في n8n";
    expect(detectFamilies(text)).toEqual(["github", "vercel", "n8n"]);
  });

  it("detects nothing in an ordinary question", () => {
    expect(detectFamilies("ما هي خدماتكم وأسعاركم؟")).toEqual([]);
  });
});

describe("focusToolNames", () => {
  it("narrows a multi-connector request to the named connector families", () => {
    const focused = focusToolNames(
      "آخر نشر في Vercel، وأول 5 مستودعات في GitHub، وworkflows المعطّلة في n8n",
      ALL
    );
    expect(focused).toEqual([
      "listGitHubRepos",
      "readGitHubFile",
      "createGitHubIssue",
      "listVercelProjects",
      "listN8nWorkflows",
      "runN8nWorkflow",
      "searchWeb",
      "createDocument",
      "saveMemory",
      "testConnectorConnection",
      "showTaskProgress",
      "listConnectorMatrix",
      "listIntegrationCatalog",
      "describeConnector",
      "readPlatformSections",
      "load_skill",
    ]);
    // Connector tools of families the message did not name are the only thing removed.
    expect(focused).not.toContain("searchGmail");
    expect(focused).not.toContain("readInstagramMedia");
    expect(focused).not.toContain("listGoogleDriveFiles");
  });

  it("keeps every tool of each named family, including the write tools", () => {
    const focused = focusToolNames(
      "راجع Gmail و Drive وأنشئ مستندًا بالملخص",
      ALL
    );
    expect(focused).toEqual([
      "listGoogleDriveFiles",
      "searchGoogleDrive",
      "getGmailAccount",
      "searchGmail",
      "sendGmailMessage",
      "searchWeb",
      "createDocument",
      "saveMemory",
      "testConnectorConnection",
      "showTaskProgress",
      "listConnectorMatrix",
      "listIntegrationCatalog",
      "describeConnector",
      "readPlatformSections",
      "load_skill",
    ]);
    // The document is part of the ask, so it must survive narrowing.
    expect(focused).toContain("createDocument");
    expect(focused).not.toContain("listVercelProjects");
    expect(focused).not.toContain("listN8nWorkflows");
  });

  it("keeps the browser tools only when the request names the browser", () => {
    const withoutBrowser = focusToolNames("قارن Vercel مع GitHub", ALL);
    const withBrowser = focusToolNames("Vercel و GitHub وافتح المتصفح", ALL);
    expect(withoutBrowser).not.toContain("browserNavigate");
    expect(withBrowser).toContain("browserNavigate");
  });

  it("does not narrow a single-connector request", () => {
    expect(focusToolNames("اعرض لي أول 5 مستودعات في GitHub", ALL)).toBeNull();
  });

  it("does not narrow a general request", () => {
    expect(focusToolNames("اكتب لي منشورًا عن التنظيف", ALL)).toBeNull();
  });

  it("does not narrow an empty message", () => {
    expect(focusToolNames("   ", ALL)).toBeNull();
  });

  it("falls back to the full set when a named family has no tools in this deployment", () => {
    const thin = [
      "publishToInstagram",
      "showTaskProgress",
      "testConnectorConnection",
    ];
    expect(focusToolNames("انستجرام و تويتر", thin)).toBeNull();
  });

  it("is deterministic and never invents a tool name", () => {
    const text = "Vercel و GitHub و n8n";
    const first = focusToolNames(text, ALL);
    const second = focusToolNames(text, ALL);
    expect(first).toEqual(second);
    expect((first ?? []).every((name) => ALL.includes(name))).toBe(true);
  });
});
