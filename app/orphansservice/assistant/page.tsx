import { OrphansAssistant } from "@/components/orphans/assistant";
import { getPlatformOrphansBinding } from "@/lib/orphans/bridge-binding";
export const metadata = {
  title: "مساعد خدمة الأيتام",
  robots: { index: false, follow: false },
};
export default function OrphansAssistantPage() {
  return <OrphansAssistant binding={getPlatformOrphansBinding()} />;
}
