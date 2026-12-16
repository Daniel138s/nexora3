export type Translate = (fa: string, en: string) => string;

/** Localize the short, server-generated labels shown beside AI tool proposals. */
export function localizeActionSummary(summary: string, t: Translate): string {
  const createdTask = summary.match(/^Create task "([\s\S]*)"$/);
  if (createdTask) return `${t("ایجاد وظیفه", "Create task")}: ${createdTask[1]}`;

  const createdProject = summary.match(/^Create project "([\s\S]*)"$/);
  if (createdProject) return `${t("ایجاد پروژه", "Create project")}: ${createdProject[1]}`;

  const updatedTask = summary.match(/^Update task (.+)$/);
  if (updatedTask) return `${t("به‌روزرسانی وظیفه", "Update task")}: ${updatedTask[1]}`;

  const labels: Record<string, [string, string]> = {
    "List tasks": ["نمایش وظایف", "List tasks"],
    "List goals": ["نمایش هدف‌ها", "List goals"],
    "List projects": ["نمایش پروژه‌ها", "List projects"],
    "List routines": ["نمایش روتین‌ها", "List routines"],
    "Check calendar": ["بررسی تقویم", "Check calendar"],
    "Review focus history": ["بررسی سابقه تمرکز", "Review focus history"],
    "Read progress": ["بررسی میزان پیشرفت", "Read progress"],
    "Propose a schedule": ["پیشنهاد برنامه زمانی", "Propose a schedule"],
  };
  const label = labels[summary];
  return label ? t(label[0], label[1]) : summary;
}
