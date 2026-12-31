import {
  AgentSurface,
  agentWorkspace,
} from "@/components/workspace/agent-surface";
import { WorkspaceBuilder } from "@/components/workspace/workspace-builder";

export default async function AppBuilder() {
  const workspace = await agentWorkspace();
  return (
    <AgentSurface
      title={workspace.ar ? "بناء المواقع والتطبيقات" : "Web & app builder"}
      workspace={workspace}
    >
      <WorkspaceBuilder
        lang={workspace.lang}
        organizationId={workspace.context.organizationId}
      />
    </AgentSurface>
  );
}
