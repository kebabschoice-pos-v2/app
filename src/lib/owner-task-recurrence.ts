export type OwnerTaskRecurrence = "none" | "daily" | "weekly" | "monthly";

export function computeNextDueAt(
  from: Date,
  recurrence: OwnerTaskRecurrence,
): Date | null {
  if (recurrence === "none") return null;
  const next = new Date(from.getTime());
  if (recurrence === "daily") next.setDate(next.getDate() + 1);
  else if (recurrence === "weekly") next.setDate(next.getDate() + 7);
  else if (recurrence === "monthly") next.setMonth(next.getMonth() + 1);
  return next;
}

export type OwnerTaskSeed = {
  business_id: string;
  outlet_id?: string | null;
  title: string;
  description?: string | null;
  priority: "low" | "medium" | "high";
  recurrence: OwnerTaskRecurrence;
  category?: string | null;
  created_by?: string | null;
  due_at?: string | null;
};

/** When marking a recurring task done, build the follow-up row. */
export function buildRolloverOwnerTask(
  completed: OwnerTaskSeed & { due_at: string | null; completed_at: string },
): OwnerTaskSeed | null {
  if (completed.recurrence === "none") return null;
  const base = completed.due_at
    ? new Date(completed.due_at)
    : new Date(completed.completed_at);
  const nextDue = computeNextDueAt(base, completed.recurrence);
  if (!nextDue) return null;
  return {
    business_id: completed.business_id,
    outlet_id: completed.outlet_id ?? null,
    title: completed.title,
    description: completed.description ?? null,
    priority: completed.priority,
    recurrence: completed.recurrence,
    category: completed.category ?? null,
    created_by: completed.created_by ?? null,
    due_at: nextDue.toISOString(),
  };
}
