import {
  OPS_SKILLS,
  type OpsSkill,
  type SkillReadiness,
  skillReadiness,
} from "@/lib/skills/ops-catalog";

interface Props {
  lang: "ar" | "en";
  registeredTools: ReadonlySet<string>;
  /** Last real passing skill_run per skill id in this workspace (from AgentExecution). */
  lastPassedAt?: ReadonlyMap<string, Date>;
}

const CATEGORIES: Record<OpsSkill["category"], [string, string]> = {
  database: ["قواعد البيانات", "Database"],
  security: ["الأمان", "Security"],
  github: ["GitHub", "GitHub"],
  deploy: ["النشر", "Deployment"],
  diagnostics: ["التشخيص", "Diagnostics"],
  coordination: ["التنسيق", "Coordination"],
  integrations: ["التكاملات", "Integrations"],
  browser: ["المتصفح", "Browser"],
};

/** Each computed status has its own words; nothing is shown as ready unless a run passed. */
export function readinessLabel(
  readiness: SkillReadiness,
  lang: "ar" | "en"
): string {
  const ar = lang === "ar";
  switch (readiness.status) {
    case "OPERATIONAL":
      return ar ? "تعمل · نجح تشغيل حقيقي" : "Operational · a real run passed";
    case "TESTING":
      return ar
        ? "الأدوات جاهزة · لم يُسجَّل تشغيل ناجح بعد"
        : "Tools ready · no passing run recorded yet";
    default:
      return ar ? "غير جاهزة" : "Not ready";
  }
}

export function OperationalSkills({
  lang,
  registeredTools,
  lastPassedAt,
}: Props) {
  const ar = lang === "ar";
  return (
    <section aria-labelledby="operational-skills-heading" className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold" id="operational-skills-heading">
          {ar ? "دليل المهارات التشغيلية" : "Operational skills catalog"}
        </h2>
        <p className="text-muted-foreground text-sm">
          {ar
            ? "الحالة محسوبة من الأدوات المسجّلة فعليًا ومن آخر تشغيل ناجح حقيقي للمهارة في مساحة عملك. «افحص المنصة بالكامل» يشغّل مهارة فحص المنصة على وكيل فحص مستقل للقراءة فقط. ولتشغيل أي مهارة في مهمة وكيل اكتب skill_run ثم اسم المهارة، والوكيل لازم يكون عنده كل أدواتها."
            : "Status is computed from the tools actually registered and from the last real passing run of each skill in your workspace. “Full platform audit” runs the platform-audit skill on a separate read-only audit agent. To run any skill in an agent task, write skill_run followed by its id; the agent must be assigned every tool it uses."}
        </p>
      </div>
      {(Object.keys(CATEGORIES) as OpsSkill["category"][]).map((category) => {
        const skills = OPS_SKILLS.filter(
          (skill) => skill.category === category
        );
        if (skills.length === 0) {
          return null;
        }
        return (
          <div className="space-y-2" key={category}>
            <h3 className="font-semibold">
              {CATEGORIES[category][ar ? 0 : 1]}
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {skills.map((skill) => {
                const readiness = skillReadiness(
                  skill,
                  registeredTools,
                  lastPassedAt?.get(skill.id) ?? null
                );
                return (
                  <article
                    className="space-y-2 rounded-lg border p-4"
                    data-skill-id={skill.id}
                    data-status={readiness.status}
                    key={skill.id}
                  >
                    <h4 className="font-medium">
                      {ar ? skill.nameAr : skill.nameEn}
                    </h4>
                    <p className="text-sm">{readinessLabel(readiness, lang)}</p>
                    {readiness.status === "NOT_READY" && (
                      <p className="text-sm">
                        {ar ? "الأدوات المفقودة: " : "Missing tools: "}
                        <span dir="ltr">
                          {readiness.missingTools.join(", ")}
                        </span>
                      </p>
                    )}
                    <p className="text-muted-foreground text-sm">
                      {ar ? "الأدوات المطلوبة: " : "Required tools: "}
                      <span dir="ltr">{skill.requiredTools.join(", ")}</span>
                    </p>
                    <p className="text-muted-foreground text-sm">
                      {ar ? "المعرّف: " : "Id: "}
                      <span dir="ltr">{skill.id}</span>
                    </p>
                  </article>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}
