import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ChatMessage, ConfirmationDecision, DisplayMessage } from "../shared/chat.ts";
import { requestReply, resolveConfirmation } from "./chat-client.ts";
import { ChatHistory } from "./ChatHistory.tsx";
import { requestTasks, updateTaskCompletion, type TaskListItem } from "./task-client.ts";
import { TaskList } from "./TaskList.tsx";

function isSendShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  // 中文输入法会用 Enter 确认选词，部分浏览器此时只报告键码 229。
  const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
  return event.key === "Enter" && !event.shiftKey && !composing;
}

export default function App() {
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [tasks, setTasks] = useState<TaskListItem[]>([]);
  const [tasksLoading, setTasksLoading] = useState(true);
  const [tasksError, setTasksError] = useState("");
  const [updatingTaskIds, setUpdatingTaskIds] = useState<Set<string>>(() => new Set());
  const input = useRef<HTMLTextAreaElement>(null);

  const refreshTasks = useCallback(async () => {
    setTasksLoading(true);
    setTasksError("");
    try {
      setTasks(await requestTasks());
    } catch (cause) {
      setTasksError(cause instanceof Error ? cause.message : "暂时无法读取任务列表。");
    } finally {
      setTasksLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshTasks();
  }, [refreshTasks]);

  async function toggleTask(task: TaskListItem) {
    if (updatingTaskIds.has(task.id)) return;
    const nextDone = !task.done;
    setUpdatingTaskIds((current) => new Set(current).add(task.id));
    setTasksError("");
    setTasks((current) =>
      current.map((item) => (item.id === task.id ? { ...item, done: nextDone } : item)),
    );

    try {
      const updated = await updateTaskCompletion(task.id, nextDone);
      setTasks((current) => current.map((item) => (item.id === updated.id ? updated : item)));
    } catch (cause) {
      setTasks((current) =>
        current.map((item) => (item.id === task.id ? { ...item, done: task.done } : item)),
      );
      setTasksError(cause instanceof Error ? cause.message : "暂时无法更新任务状态。");
    } finally {
      setUpdatingTaskIds((current) => {
        const next = new Set(current);
        next.delete(task.id);
        return next;
      });
    }
  }

  async function send(text: string) {
    const content = text.trim();
    if (!content || pending) return;
    const outgoing: DisplayMessage[] = [...messages, { role: "user", content }];
    setMessages(outgoing);
    setDraft("");
    setPending(true);
    setError("");
    try {
      const answer = await requestReply(toChatHistory(outgoing));
      setMessages([
        ...outgoing,
        {
          role: "assistant",
          content: answer.reply,
          confirmation: answer.confirmation,
          ...(answer.confirmation && { confirmationState: "available" }),
        },
      ]);
      void refreshTasks();
    } catch (cause) {
      setMessages(messages);
      setDraft(text);
      setError(cause instanceof Error ? `发送失败：${cause.message}` : "发送失败，请重试。");
    } finally {
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  async function decideConfirmation(messageIndex: number, action: ConfirmationDecision) {
    if (pending) return;
    const target = messages[messageIndex];
    const confirmation = target?.confirmation;
    if (!confirmation || target.confirmationState !== "available") return;

    const original = messages;
    const marked = messages.map((message, index) =>
      index === messageIndex ? { ...message, confirmationState: "pending" as const } : message,
    );
    const choice =
      action === "confirm"
        ? `仍然添加「${confirmation.proposedTitle}」`
        : `取消添加「${confirmation.proposedTitle}」`;
    const outgoing: DisplayMessage[] = [...marked, { role: "user", content: choice }];
    setMessages(outgoing);
    setPending(true);
    setError("");

    try {
      const answer = await resolveConfirmation(confirmation.id, action);
      const settled = outgoing.map((message, index) =>
        index === messageIndex
          ? {
              ...message,
              confirmationState:
                action === "confirm" ? ("confirmed" as const) : ("cancelled" as const),
            }
          : message,
      );
      setMessages([...settled, { role: "assistant", content: answer.reply }]);
      void refreshTasks();
    } catch (cause) {
      setMessages(original);
      setError(cause instanceof Error ? `操作失败：${cause.message}` : "操作失败，请重试。");
    } finally {
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  return (
    <div className="app">
      <header>
        <img src="/logo.png" alt="" />
        <strong>TokeNow</strong>
        <span>小明智能体</span>
      </header>
      <main>
        <div className="workspace">
          <section className="chat-panel" aria-label="智能体对话">
            <ChatHistory
              messages={messages}
              pending={pending}
              onSelectPrompt={send}
              onResolveConfirmation={decideConfirmation}
            />
            <div className="compose">
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void send(draft);
                }}
              >
                <textarea
                  aria-label="消息"
                  ref={input}
                  placeholder="输入消息…"
                  rows={2}
                  value={draft}
                  readOnly={pending}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (isSendShortcut(event)) {
                      event.preventDefault();
                      void send(draft);
                    }
                  }}
                />
                <button className="send" disabled={pending || !draft.trim()} aria-label="发送消息">
                  ↑
                </button>
              </form>
              <small>Enter 发送 · Shift + Enter 换行</small>
            </div>
          </section>
          <TaskList
            tasks={tasks}
            loading={tasksLoading}
            error={tasksError}
            updatingTaskIds={updatingTaskIds}
            onToggle={(task) => void toggleTask(task)}
          />
        </div>
      </main>
    </div>
  );
}

function toChatHistory(messages: DisplayMessage[]): ChatMessage[] {
  return messages.map(({ role, content }) => ({ role, content }));
}
