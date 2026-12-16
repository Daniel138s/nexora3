"use client";

import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useToast } from "@/components/ui/toast";
import { useLanguage } from "@/components/i18n/language-provider";
import { useCreateTask } from "@/features/tasks/queries";
import type { TaskDefaults } from "./task-form-dialog";

/** One-line "add a task" input (Enter to add). */
export function QuickAdd({ defaults, placeholder = "Add a task and press Enter" }: { defaults?: TaskDefaults; placeholder?: string }) {
  const [title, setTitle] = useState("");
  const { t } = useLanguage();
  const create = useCreateTask();
  const toast = useToast();

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = title.trim();
    if (!value) return;
    create.mutate(
      {
        title: value,
        ...(defaults?.projectId ? { projectId: defaults.projectId } : {}),
        ...(defaults?.goalId ? { goalId: defaults.goalId } : {}),
        ...(defaults?.milestoneId ? { milestoneId: defaults.milestoneId } : {}),
      },
      { onSuccess: () => setTitle(""), onError: (e) => toast.error(e) },
    );
  }

  return (
    <form onSubmit={submit} className="quick-add-form flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-card focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-100/70">
      <Plus size={16} className="text-faint" aria-hidden="true" />
      <input
        aria-label={t("عنوان وظیفهٔ جدید", "New task title")}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={120}
        placeholder={placeholder === "Add a task and press Enter" ? t("یک وظیفه بنویس و Enter بزن…", "Add a task and press Enter…") : placeholder}
        disabled={create.isPending}
        className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-faint"
      />
    </form>
  );
}
