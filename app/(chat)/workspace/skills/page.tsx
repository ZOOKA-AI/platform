import { redirect } from "next/navigation";

import { OperationalSkills } from "@/components/operational-skills";
import { SkillsConsole } from "@/components/skills-console";
import { WORKER_TOOLS } from "@/lib/agents/worker";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { dirOf, fontOf, getLang } from "@/lib/i18n";
import { lastSkillPasses } from "@/lib/skills/skill-runs";
import { SKILL_PACKS } from "@/lib/skills/workspace-skill-packs";

export default async function WorkspaceSkillsPage() {
  const context = await getWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  const lang = await getLang();
  const passes = await lastSkillPasses(
    context.organizationId,
    context.user?.id ?? null
  );

  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4"
      dir={dirOf(lang)}
      lang={lang}
      style={{ fontFamily: fontOf(lang) }}
    >
      <SkillsConsole
        canManage={["owner", "admin"].includes(String(context.role))}
        lang={lang}
        packs={Object.entries(SKILL_PACKS).map(
          ([slug, { version, nameAr, nameEn }]) => ({
            slug,
            version,
            name: lang === "ar" ? nameAr : nameEn,
          })
        )}
      />
      <OperationalSkills
        lang={lang}
        lastPassedAt={passes}
        registeredTools={new Set(Object.keys(WORKER_TOOLS))}
      />
    </main>
  );
}
