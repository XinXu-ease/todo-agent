import type { TaskListItem } from "./task-client.ts";

interface TaskListProps {
  tasks: TaskListItem[];
  loading: boolean;
  error: string;
  updatingTaskIds: ReadonlySet<string>;
  onToggle: (task: TaskListItem) => void;
}

export function TaskList({ tasks, loading, error, updatingTaskIds, onToggle }: TaskListProps) {
  return (
    <aside className="task-panel" aria-labelledby="task-list-title">
      <div className="task-panel-heading">
        <div>
          <p>Todo List</p>
          <h2 id="task-list-title">我的任务</h2>
        </div>
        <span className="task-count" aria-label={`${tasks.length} 个任务`}>
          {tasks.length}
        </span>
      </div>

      <div className="task-table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Title</th>
              <th scope="col" className="status-column">
                完成
              </th>
              <th scope="col">截止时间</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => (
              <tr key={task.id} className={task.done ? "task-complete" : undefined}>
                <td>{task.title}</td>
                <td className="status-column">
                  <button
                    type="button"
                    className={`task-check${task.done ? " checked" : ""}`}
                    role="checkbox"
                    aria-checked={task.done}
                    aria-label={`${task.title}：${task.done ? "标记为未完成" : "标记为已完成"}`}
                    disabled={updatingTaskIds.has(task.id)}
                    onClick={() => onToggle(task)}
                  >
                    {updatingTaskIds.has(task.id) ? "…" : task.done ? "✓" : ""}
                  </button>
                </td>
                <td className="due-date">{task.dueDate ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {!loading && !error && tasks.length === 0 && (
          <div className="task-empty">
            <span aria-hidden="true">✓</span>
            <p>还没有任务</p>
            <small>在左侧告诉小明要记录什么吧</small>
          </div>
        )}
        {loading && tasks.length === 0 && <p className="task-state">正在读取任务…</p>}
        {error && <p className="task-state task-list-error">{error}</p>}
      </div>
    </aside>
  );
}
