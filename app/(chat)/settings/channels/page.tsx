import { redirect } from "next/navigation";

import { ChannelsSettings } from "@/components/settings/channels-settings";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { listAgentChannels } from "@/lib/db/agent-channels";
import { listWorkspaceSecrets } from "@/lib/db/workspace-secrets";

export const metadata = { title: "القنوات — ZOOKA-AI" };

export default async function ChannelsSettingsPage() {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  if (context.role !== "owner" && context.role !== "admin") {
    return (
      <main className="mx-auto w-full max-w-3xl p-6">
        <h1 className="text-xl font-semibold">القنوات</h1>
        <p className="mt-2 text-sm">
          إدارة ربط القنوات وإلغاء ربطها لمالك مساحة العمل أو مديرها فقط.
        </p>
      </main>
    );
  }
  const [channels, secrets] = await Promise.all([
    listAgentChannels(context.organizationId),
    listWorkspaceSecrets(context.organizationId),
  ]);

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">القنوات</h1>
        <p className="text-muted-foreground text-sm">
          اربط تلجرام أو واتساب أو سلاك بوكيل مساحة العمل. الرسائل الواردة من
          مرسل مرتبط تُوجَّه إلى الوكيل نفسه الذي يجيب في المحادثة، والرد يعود على
          نفس القناة.
        </p>
      </header>
      <ChannelsSettings
        displayedOrganizationId={context.organizationId}
        initialChannels={channels.map((channel) => ({
          id: channel.id,
          provider: channel.provider,
          externalId: channel.externalId,
          displayName: channel.displayName,
          enabled: channel.enabled,
          messageCount: channel.messageCount,
          lastSeenAt: channel.lastSeenAt
            ? channel.lastSeenAt.toISOString()
            : null,
          secretName: channel.secretName,
        }))}
        isArabic
        key={JSON.stringify([context.user.id, context.organizationId])}
        secretNames={secrets.map((secret) => secret.name)}
      />
    </main>
  );
}
