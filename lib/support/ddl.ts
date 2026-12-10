/**
 * Support inbox tables (migration 0072).
 *
 * The WhatsApp support centre keeps one conversation per WhatsApp id and every
 * message in both directions, so a human can pick a thread up and the monthly
 * free-service-message count can be enforced from the same place it is spent.
 *
 * These tables are platform-level, not tenant data: a WhatsApp customer has no
 * organization. They therefore follow the PhoneOtp pattern (migration 0056):
 * Row Level Security on, no policy and no runtime grant, so only the bootstrap
 * connection used by server-side support code can read or write them.
 */
export const SUPPORT_INBOX_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS "SupportConversation" (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "waId" text NOT NULL UNIQUE,
    "profileName" text,
    "ticketRef" text NOT NULL,
    status text NOT NULL DEFAULT 'open',
    language text,
    "needsHuman" boolean NOT NULL DEFAULT false,
    "messageCount" integer NOT NULL DEFAULT 0,
    "lastInboundAt" timestamp with time zone,
    "lastOutboundAt" timestamp with time zone,
    "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
    "updatedAt" timestamp with time zone NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS "SupportMessage" (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "conversationId" uuid NOT NULL REFERENCES "SupportConversation"(id) ON DELETE CASCADE,
    "waId" text NOT NULL,
    direction text NOT NULL,
    "messageId" text,
    body text,
    intent text,
    model text,
    "sendStatus" text,
    "createdAt" timestamp with time zone NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS support_message_external_id
    ON "SupportMessage"("messageId") WHERE "messageId" IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS support_message_conversation
    ON "SupportMessage"("conversationId", "createdAt" DESC)`,
  `CREATE INDEX IF NOT EXISTS support_message_outbound_month
    ON "SupportMessage"(direction, "createdAt" DESC)`,
  `ALTER TABLE "SupportConversation" ENABLE ROW LEVEL SECURITY`,
  `ALTER TABLE "SupportMessage" ENABLE ROW LEVEL SECURITY`,
];
