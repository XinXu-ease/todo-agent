import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import type { ChatMessage, ConfirmationDecision, DisplayMessage } from "../shared/chat.ts";
import { requestReply, resolveConfirmation } from "./chat-client.ts";
import { ChatHistory } from "./ChatHistory.tsx";
import {
  requestTasks,
  subscribeToTasks,
  updateTaskCompletion,
  type TaskListItem,
} from "./task-client.ts";
import { TaskList } from "./TaskList.tsx";

export type AppSurface = "web" | "chat" | "tasks" | "floating";

interface AppProps {
  surface?: AppSurface;
}

function isSendShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  // 中文输入法会用 Enter 确认选词，部分浏览器此时只报告键码 229。
  const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
  return event.key === "Enter" && !event.shiftKey && !composing;
}

export default function App({ surface = "web" }: AppProps) {
  useEffect(() => {
    function hideDesktopPanels(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") window.desktopAPI?.hidePanels();
    }
    window.addEventListener("keydown", hideDesktopPanels);
    return () => window.removeEventListener("keydown", hideDesktopPanels);
  }, []);

  if (surface === "floating") return <FloatingSurface />;
  if (surface === "chat") return <ChatSurface />;
  if (surface === "tasks") return <TasksSurface />;
  return <WebSurface />;
}

function WebSurface() {
  return (
    <div className="app">
      <BrandHeader />
      <main>
        <div className="workspace">
          <ChatPanel />
          <TaskPanel />
        </div>
      </main>
    </div>
  );
}

function ChatSurface() {
  return (
    <div className="app desktop-surface chat-surface">
      <main>
        <ChatPanel />
      </main>
    </div>
  );
}

function TasksSurface() {
  return (
    <div className="app desktop-surface tasks-surface">
      <TaskPanel />
    </div>
  );
}

function BrandHeader() {
  return (
    <header>
      <img src="/logo.png" alt="" />
      <strong>TokeNow</strong>
      <span>小明智能体</span>
    </header>
  );
}

function ChatPanel() {
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);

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
    } catch (cause) {
      setMessages(original);
      setError(cause instanceof Error ? `操作失败：${cause.message}` : "操作失败，请重试。");
    } finally {
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  return (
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
  );
}

function TaskPanel() {
  const { tasks, loading, error, updatingTaskIds, refreshTasks, toggleTask } = useTaskList();

  useEffect(() => {
    function refreshVisibleTasks() {
      if (document.visibilityState === "visible") void refreshTasks();
    }
    document.addEventListener("visibilitychange", refreshVisibleTasks);
    return () => document.removeEventListener("visibilitychange", refreshVisibleTasks);
  }, [refreshTasks]);

  return (
    <TaskList
      tasks={tasks}
      loading={loading}
      error={error}
      updatingTaskIds={updatingTaskIds}
      onToggle={(task) => void toggleTask(task)}
    />
  );
}

function useTaskList() {
  const [tasks, setTasks] = useState<TaskListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatingTaskIds, setUpdatingTaskIds] = useState<Set<string>>(() => new Set());

  const refreshTasks = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setTasks(await requestTasks());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "暂时无法读取任务列表。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshTasks();
    return subscribeToTasks((nextTasks) => {
      setTasks(nextTasks);
      setLoading(false);
      setError("");
    });
  }, [refreshTasks]);

  async function toggleTask(task: TaskListItem) {
    if (updatingTaskIds.has(task.id)) return;
    const nextDone = !task.done;
    setUpdatingTaskIds((current) => new Set(current).add(task.id));
    setError("");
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
      setError(cause instanceof Error ? cause.message : "暂时无法更新任务状态。");
    } finally {
      setUpdatingTaskIds((current) => {
        const next = new Set(current);
        next.delete(task.id);
        return next;
      });
    }
  }

  return { tasks, loading, error, updatingTaskIds, refreshTasks, toggleTask };
}

function FloatingSurface() {
  function sendPointer(phase: "down" | "move" | "up", event: MouseEvent<HTMLButtonElement>) {
    if (phase === "down") {
      if (event.button !== 0) return;
    }
    if (phase === "move" && (event.buttons & 1) === 0) return;
    if (phase === "up" && event.button !== 0) return;
    window.desktopAPI?.floatingPointer(phase);
  }

  return (
    <div className="floating-surface">
      <button
        type="button"
        className="floating-icon"
        aria-label="打开小明智能体"
        onMouseDown={(event) => sendPointer("down", event)}
        onMouseMove={(event) => sendPointer("move", event)}
        onMouseUp={(event) => sendPointer("up", event)}
        onDragStart={(event) => event.preventDefault()}
        onContextMenu={(event) => {
          event.preventDefault();
          window.desktopAPI?.openTasks();
        }}
      >
        <img src="/logo.png" alt="" draggable={false} />
      </button>
    </div>
  );
}

function toChatHistory(messages: DisplayMessage[]): ChatMessage[] {
  return messages.map(({ role, content }) => ({ role, content }));
}
