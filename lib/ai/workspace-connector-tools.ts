import type { ToolSet } from "ai";
import { createConnectorTools } from "@/lib/ai/tools/connectors";
import { createEmailRoutingTools } from "@/lib/ai/tools/email-routing";
import { createFacebookTools } from "@/lib/ai/tools/facebook";
import { createGitHubTools } from "@/lib/ai/tools/github";
import { createGoogleAdsTools } from "@/lib/ai/tools/google-ads";
import { createCalendarTools } from "@/lib/ai/tools/google-calendar";
import { createGoogleDriveTools } from "@/lib/ai/tools/google-drive";
import { createGmailTools } from "@/lib/ai/tools/google-gmail";
import { createInstagramTools } from "@/lib/ai/tools/instagram";
import { createIntegrationSetupTools } from "@/lib/ai/tools/integration-setup";
import { createLinkedInTools } from "@/lib/ai/tools/linkedin";
import { createN8nTools } from "@/lib/ai/tools/n8n";
import { createSnapchatTools } from "@/lib/ai/tools/snapchat";
import { createTelegramAdsTools } from "@/lib/ai/tools/telegram-ads";
import { createTelegramBotTools } from "@/lib/ai/tools/telegram-bot";
import { createXTools } from "@/lib/ai/tools/x";
import {
  type ConnectorToolPrincipal,
  restrictConnectorTools,
} from "@/lib/integrations/tool-access";

/** All factories bind DB phases and credentials to the server's workspace/user. */
export function createWorkspaceConnectorTools(
  principal: ConnectorToolPrincipal,
  options: { chatId?: string } = {}
): ToolSet {
  const { organizationId, userId } = principal;
  return restrictConnectorTools(
    {
      ...createConnectorTools(organizationId, userId, options),
      ...createIntegrationSetupTools(organizationId, userId, options),
      ...createGmailTools(organizationId, userId),
      ...createGoogleDriveTools(organizationId, userId),
      ...createCalendarTools(organizationId, userId),
      ...createN8nTools(organizationId, userId),
      ...createGitHubTools(organizationId, { ...options, userId }),
      ...createXTools(organizationId, userId),
      ...createInstagramTools(organizationId, userId),
      ...createFacebookTools(organizationId, userId),
      ...createLinkedInTools(organizationId, userId),
      ...createSnapchatTools(organizationId, userId),
      ...createTelegramAdsTools(organizationId, userId),
      ...createTelegramBotTools(organizationId, userId),
      ...createEmailRoutingTools(organizationId, userId),
      ...createGoogleAdsTools(organizationId, userId),
    },
    principal
  ) as ToolSet;
}
