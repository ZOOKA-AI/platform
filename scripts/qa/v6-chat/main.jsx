import { createRoot } from "react-dom/client";
import { TaskBrowserPanel } from "@/components/agent/task-browser-panel";
import "@/app/globals.css";

const params = new URLSearchParams(location.search);
createRoot(document.getElementById("root")).render(
  <TaskBrowserPanel
    lang={params.get("lang") === "en" ? "en" : "ar"}
    sessionId={params.get("id")}
    streaming
  />
);
