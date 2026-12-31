import { AudioLines, MonitorSmartphone } from "lucide-react";
import { LiveSessionConsole } from "@/components/live-session-console";
import { RealtimeVoiceControl } from "@/components/realtime-voice-control";
import {
  AgentSurface,
  agentWorkspace,
} from "@/components/workspace/agent-surface";

export default async function LivePage() {
  const workspace = await agentWorkspace();
  const { ar, lang, context } = workspace;
  return (
    <AgentSurface
      title={ar ? "الصوت والجلسات" : "Voice & live sessions"}
      workspace={workspace}
    >
      <main className="grid gap-4 md:grid-cols-2">
        <section className="flex flex-col gap-4 rounded-2xl border p-5">
          <AudioLines className="size-10 text-cyan-600" />
          <h2 className="text-lg font-semibold">
            {ar ? "محادثة صوتية مع زوكا" : "Talk to Zooka"}
          </h2>
          <p className="text-muted-foreground text-sm">
            {ar
              ? "ابدأ المحادثة بزر الميكروفون عند توفر الخدمة. يُرسل الصوت لمزوّد المحادثة بعد موافقتك."
              : "Start with the microphone when available. Audio is sent to the voice provider only after you start."}
          </p>
          <RealtimeVoiceControl lang={lang} />
        </section>
        <section className="flex flex-col gap-4 rounded-2xl border p-5">
          <MonitorSmartphone className="size-10 text-indigo-500" />
          <h2 className="text-lg font-semibold">
            {ar ? "غرفة مشتركة لأعضاء المساحة" : "Shared workspace room"}
          </h2>
          <p className="text-muted-foreground text-sm">
            {ar
              ? "افتح الجلسة من الهاتف والكمبيوتر في نفس مساحة العمل. يمكن لأعضاء المساحة الانضمام. اختر الكاميرا أو الشاشة أو الصوت بنفسك، وتأكد من إخفاء المعلومات الخاصة قبل المشاركة."
              : "Open this room on your phone and computer in the same workspace. Workspace members may join. Choose camera, screen or audio yourself. Hide private information before sharing."}
          </p>
          <div className="flex items-center gap-2 rounded-xl border p-3">
            <LiveSessionConsole
              lang={lang}
              slug={`ws-${context.organizationId}`}
            />
            <span className="text-sm">
              {ar ? "إعداد الجلسة والمعاينة" : "Session setup and preview"}
            </span>
          </div>
        </section>
      </main>
    </AgentSurface>
  );
}
