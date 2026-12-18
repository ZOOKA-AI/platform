// Builds the self-serve personal data export (GET /api/account/export).
// Pure: the database reader passes rows in, this decides what leaves the
// server. Secrets never leave — the user row is rebuilt from an allowlist, so
// a password hash or any column added later cannot slip into the file — and a
// message is only exported when it belongs to one of the user's own chats.

export const ACCOUNT_EXPORT_FORMAT = "zooka-account-export/v1";

export const ACCOUNT_EXPORT_LIMITS = {
  chats: 1000,
  messages: 20_000,
  documents: 2000,
  usageEvents: 5000,
  memories: 1000,
} as const;

type Row = Record<string, unknown>;

export interface AccountExportInput {
  user: Row;
  profile?: { name: string; photo: string } | null;
  memberships: Row[];
  chats: Row[];
  messages: Row[];
  documents: Row[];
  usageEvents: Row[];
  memories: Row[];
}

const USER_FIELDS = [
  "id",
  "email",
  "emailVerifiedAt",
  "createdAt",
  "signupSource",
  "signupMedium",
  "signupCampaign",
  "signupReferrer",
] as const;

function pick(row: Row, fields: readonly string[]): Row {
  const out: Row = {};
  for (const field of fields) {
    if (field in row) {
      out[field] = row[field];
    }
  }
  return out;
}

export function buildAccountExport(
  input: AccountExportInput,
  now: Date = new Date()
) {
  const account = pick(input.user, USER_FIELDS);
  if (input.profile?.name || input.profile?.photo) {
    account.displayName = input.profile.name;
    account.photo = input.profile.photo;
  }
  const chats = input.chats.slice(0, ACCOUNT_EXPORT_LIMITS.chats);
  const chatIds = new Set(chats.map((row) => String(row.id)));
  const ownMessages = input.messages.filter((row) =>
    chatIds.has(String(row.chatId))
  );
  const messages = ownMessages.slice(0, ACCOUNT_EXPORT_LIMITS.messages);
  const documents = input.documents.slice(0, ACCOUNT_EXPORT_LIMITS.documents);
  const usageEvents = input.usageEvents.slice(
    0,
    ACCOUNT_EXPORT_LIMITS.usageEvents
  );
  const memories = input.memories.slice(0, ACCOUNT_EXPORT_LIMITS.memories);

  return {
    format: ACCOUNT_EXPORT_FORMAT,
    generatedAt: now.toISOString(),
    account,
    memberships: input.memberships.map((row) =>
      pick(row, ["organizationId", "organizationName", "role", "createdAt"])
    ),
    chats: chats.map((row) =>
      pick(row, ["id", "title", "organizationId", "visibility", "createdAt"])
    ),
    messages: messages.map((row) =>
      pick(row, ["id", "chatId", "role", "parts", "attachments", "createdAt"])
    ),
    documents: documents.map((row) =>
      pick(row, [
        "id",
        "title",
        "kind",
        "content",
        "organizationId",
        "createdAt",
      ])
    ),
    usageEvents: usageEvents.map((row) =>
      pick(row, ["event", "quantity", "organizationId", "createdAt"])
    ),
    memories: memories.map((row) =>
      pick(row, ["organizationId", "key", "value", "importance", "updatedAt"])
    ),
    truncated: {
      chats: input.chats.length > chats.length,
      messages: ownMessages.length > messages.length,
      documents: input.documents.length > documents.length,
      usageEvents: input.usageEvents.length > usageEvents.length,
      memories: input.memories.length > memories.length,
    },
    excluded: [
      "password",
      "oauth_tokens",
      "workspace_secrets",
      "other_members_content",
    ],
  };
}

export function accountExportFilename(now: Date = new Date()) {
  return `zooka-account-export-${now.toISOString().slice(0, 10)}.json`;
}
