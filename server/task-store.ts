import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

const dueDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const storedTask = z.looseObject({
  id: z.string(),
  title: z.string(),
  done: z.boolean(),
  dueDate: dueDateSchema.optional(),
});
const taskList = z.array(storedTask);
export type Task = z.infer<typeof storedTask>;
export type TaskChanges = Partial<Pick<Task, "title" | "done">> & {
  dueDate?: string | null;
};
export type TaskListListener = (tasks: Task[]) => void;

export interface TaskStore {
  list(): Task[];
  create(title: string, dueDate?: string): Task;
  update(id: string, changes: TaskChanges): Task | undefined;
  remove(id: string): boolean;
  subscribe(listener: TaskListListener): () => void;
}

export function createJsonTaskStore(filename: string): TaskStore {
  const listeners = new Set<TaskListListener>();

  function list(): Task[] {
    if (!existsSync(filename)) return [];
    return taskList.parse(JSON.parse(readFileSync(filename, "utf8")));
  }

  // 同一服务进程内同步完成读写；替换文件前，原清单始终完整可读。
  function save(tasks: Task[]) {
    mkdirSync(dirname(filename), { recursive: true });
    const temporary = filename + ".tmp";
    writeFileSync(temporary, JSON.stringify(tasks, null, 2) + "\n");
    renameSync(temporary, filename);
    const snapshot = structuredClone(tasks);
    for (const listener of listeners) {
      try {
        listener(structuredClone(snapshot));
      } catch (error) {
        console.error("通知任务列表变更失败：", error);
      }
    }
  }

  return {
    list,

    create(title, dueDate) {
      const task: Task = { id: randomUUID(), title, done: false, ...(dueDate && { dueDate }) };
      save([...list(), task]);
      return task;
    },

    update(id, changes) {
      const tasks = list();
      const task = tasks.find((item) => item.id === id);
      if (!task) return undefined;

      const { dueDate, ...otherChanges } = changes;
      Object.assign(task, otherChanges);
      if (dueDate === null) delete task.dueDate;
      else if (dueDate !== undefined) task.dueDate = dueDate;
      save(tasks);
      return task;
    },

    remove(id) {
      const tasks = list();
      const remaining = tasks.filter((task) => task.id !== id);
      if (remaining.length === tasks.length) return false;

      save(remaining);
      return true;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
