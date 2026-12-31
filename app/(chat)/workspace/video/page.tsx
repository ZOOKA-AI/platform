import { StudioConsole } from "@/components/studio-console";
import {
  AgentSurface,
  agentWorkspace,
} from "@/components/workspace/agent-surface";
import { TitleVideo } from "@/components/workspace/title-video";

export default async function VideoPage() {
  const workspace = await agentWorkspace();
  return (
    <AgentSurface
      title={workspace.ar ? "صناعة الفيديو" : "Video production"}
      workspace={workspace}
    >
      <TitleVideo ar={workspace.ar} />
      <StudioConsole initialTab="video" />
    </AgentSurface>
  );
}
