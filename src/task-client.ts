export interface TaskListItem {
  id: string;
  title: string;
  done: boolean;
  dueDate?: string;
}

export async function requestTasks(): Promise<TaskListItem[]> {
  const response = await fetch("/api/tasks");
  const body: unknown = await response.json();

  if (response.ok && isTaskList(body)) return body;
  const error = readApiError(body);
  if (error) throw new Error(error);
  throw new Error("暂时无法读取任务列表。");
}

export async function updateTaskCompletion(id: string, done: boolean): Promise<TaskListItem> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ done }),
  });
  const body: unknown = await response.json();

  if (response.ok && isTaskListItem(body)) return body;
  const error = readApiError(body);
  if (error) throw new Error(error);
  throw new Error("暂时无法更新任务状态。");
}

function isTaskList(value: unknown): value is TaskListItem[] {
  return Array.isArray(value) && value.every(isTaskListItem);
}

function isTaskListItem(value: unknown): value is TaskListItem {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "title" in value &&
    typeof value.title === "string" &&
    "done" in value &&
    typeof value.done === "boolean" &&
    (!("dueDate" in value) || value.dueDate === undefined || typeof value.dueDate === "string")
  );
}

function readApiError(value: unknown): string | undefined {
  if (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
  ) {
    return value.error;
  }
  return undefined;
}
