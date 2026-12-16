"use client";

import { useEffect, useState, type FormEvent } from "react";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/form";
import { Button, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useCreateBlocks, useUpdateBlock } from "@/features/schedule/queries";
import { useTasks } from "@/features/tasks/queries";
import type { ScheduleBlock } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { localDate, localTime, todayIn, zonedToUtc } from "@/lib/tz";

/** Create or edit one calendar block. Conflicts are detected by the API (409 SCHEDULE_CONFLICT). */
export function BlockFormDialog({ open, onClose, block, defaultDate, defaultTime, defaultTitle }: { open: boolean; onClose: () => void; block?: ScheduleBlock | null; defaultDate?: string; defaultTime?: string; defaultTitle?: string }) {
  const { user } = useAuth();
  const timezone = user?.timezone ?? "UTC";
  const toast = useToast();
  const create = useCreateBlocks();
  const update = useUpdateBlock();
  const openTasks = useTasks({ pageSize: 100, sort: "dueAt", order: "asc" });
  const [form, setForm] = useState({ taskId: "", title: "", date: "", start: "09:00", end: "10:00" });
  const [error, setError] = useState<FormError | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm(
      block
        ? { taskId: block.taskId ?? "", title: block.title, date: localDate(block.startsAt, timezone), start: localTime(block.startsAt, timezone), end: localTime(block.endsAt, timezone) }
        : { taskId: "", title: defaultTitle ?? "", date: defaultDate ?? todayIn(timezone), start: defaultTime ?? "09:00", end: defaultTime ? (Number(defaultTime.slice(0, 2)) >= 23 ? "23:59" : `${String(Number(defaultTime.slice(0, 2)) + 1).padStart(2, "0")}:00`) : "10:00" },
    );
    setError(null);
  }, [open, block, defaultDate, defaultTime, defaultTitle, timezone]);

  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const selectable = (openTasks.data?.items ?? []).filter((t) => t.status === "todo" || t.status === "in_progress");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!block && !form.taskId && !form.title.trim()) {
      setError({ message: "Pick a task or give the block a title.", fields: { title: "Required" } });
      return;
    }
    if (form.end <= form.start) {
      setError({ message: "Please check the highlighted fields.", fields: { end: "End time must be after the start time" } });
      return;
    }
    const startsAt = zonedToUtc(form.date, form.start, timezone).toISOString();
    const endsAt = zonedToUtc(form.date, form.end, timezone).toISOString();
    try {
      if (block) {
        await update.mutateAsync({ id: block.id, title: form.title, startsAt, endsAt });
        toast.success("Block updated");
      } else {
        await create.mutateAsync([{ startsAt, endsAt, ...(form.taskId ? { taskId: form.taskId } : {}), ...(form.title.trim() ? { title: form.title.trim() } : {}) }]);
        toast.success("Block added");
      }
      onClose();
    } catch (e) {
      setError(readFormError(e));
    }
  }

  const pending = create.isPending || update.isPending;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={block ? "Edit block" : "Add to calendar"}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="block-form" disabled={pending}>{pending ? "Saving..." : "Save"}</Button>
        </>
      }
    >
      <form id="block-form" onSubmit={submit} className="space-y-4" noValidate>
        {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error.message}</p>}
        {!block && (
          <Select label="Task" name="taskId" value={form.taskId} onChange={(e) => set("taskId", e.target.value)} error={error?.fields.taskId}>
            <option value="">No task (custom block)</option>
            {selectable.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </Select>
        )}
        <Input label={form.taskId ? "Title (optional)" : "Title"} name="title" value={form.title} maxLength={160} onChange={(e) => set("title", e.target.value)} error={error?.fields.title} />
        <Input label="Date" name="date" type="date" value={form.date} onChange={(e) => set("date", e.target.value)} required />
        <div className="grid grid-cols-2 gap-4">
          <Input label="Starts" name="start" type="time" value={form.start} onChange={(e) => set("start", e.target.value)} required />
          <Input label="Ends" name="end" type="time" value={form.end} onChange={(e) => set("end", e.target.value)} required error={error?.fields.end ?? error?.fields.endsAt} />
        </div>
      </form>
    </Dialog>
  );
}
