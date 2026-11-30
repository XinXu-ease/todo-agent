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
import { requestTranscription } from "./transcription-client.ts";
import { VoiceRecorder } from "./voice-recorder.ts";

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
  const recorder = useRef<VoiceRecorder | undefined>(undefined);
  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const voiceStateRef = useRef<VoiceState>("idle");

  function updateVoiceState(next: VoiceState) {
    voiceStateRef.current = next;
    setVoiceState(next);
  }

  const cancelVoiceInput = useCallback(() => {
    recorder.current?.cancel();
    recorder.current = undefined;
    if (
      voiceStateRef.current === "recording" ||
      voiceStateRef.current === "requesting-permission"
    ) {
      updateVoiceState("idle");
    }
  }, []);

  const toggleVoiceInput = useCallback(async () => {
    if (pending || voiceStateRef.current === "transcribing") return;
    if (voiceStateRef.current === "recording") {
      const activeRecorder = recorder.current;
      if (!activeRecorder) return;
      updateVoiceState("transcribing");
      try {
        const audio = await activeRecorder.stop();
        recorder.current = undefined;
        const result = await requestTranscription(audio);
        setDraft((current) => (current ? `${current} ${result.text}` : result.text));
        updateVoiceState("idle");
        requestAnimationFrame(() => input.current?.focus());
      } catch (cause) {
        recorder.current = undefined;
        updateVoiceState("error");
        setError(
          cause instanceof Error ? `语音输入失败：${cause.message}` : "语音输入失败，请重试。",
        );
      }
      return;
    }

    setError("");
    updateVoiceState("requesting-permission");
    const nextRecorder = new VoiceRecorder();
    recorder.current = nextRecorder;
    try {
      await nextRecorder.start(() => void toggleVoiceInput());
      updateVoiceState("recording");
    } catch (cause) {
      nextRecorder.cancel();
      recorder.current = undefined;
      updateVoiceState("error");
      setError(cause instanceof Error ? `无法使用麦克风：${cause.message}` : "无法使用麦克风。");
    }
  }, [pending]);

  const stopVoiceInput = useCallback(() => {
    if (voiceStateRef.current === "recording") void toggleVoiceInput();
  }, [toggleVoiceInput]);

  useEffect(() => {
    const removeListener = window.desktopAPI?.onVoiceToggle(() => void toggleVoiceInput());
    const removeStopListener = window.desktopAPI?.onVoiceStop(stopVoiceInput);
    function stopOnTyping(event: globalThis.KeyboardEvent) {
      if (voiceStateRef.current !== "recording") return;
      if (
        event.key === "Shift" ||
        event.key === "Control" ||
        event.key === "Alt" ||
        event.key === "Meta"
      ) {
        return;
      }
      event.preventDefault();
      stopVoiceInput();
    }
    window.addEventListener("blur", cancelVoiceInput);
    window.addEventListener("keydown", stopOnTyping, true);
    return () => {
      removeListener?.();
      removeStopListener?.();
      window.removeEventListener("blur", cancelVoiceInput);
      window.removeEventListener("keydown", stopOnTyping, true);
      cancelVoiceInput();
    };
  }, [cancelVoiceInput, stopVoiceInput, toggleVoiceInput]);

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
            readOnly={pending || voiceState === "transcribing"}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (isSendShortcut(event)) {
                event.preventDefault();
                void send(draft);
              }
            }}
          />
          {window.desktopAPI && (
            <button
              type="button"
              className={`voice ${voiceState}`}
              onClick={() => void toggleVoiceInput()}
              disabled={pending || voiceState === "transcribing"}
              aria-label={voiceLabel(voiceState)}
              title={voiceLabel(voiceState)}
            >
              {voiceState === "recording" ? "■" : "●"}
            </button>
          )}
          <button className="send" disabled={pending || !draft.trim()} aria-label="发送消息">
            ↑
          </button>
        </form>
        {voiceState === "recording" && (
          <small className="voice-status">正在聆听，再按快捷键停止</small>
        )}
        {voiceState === "requesting-permission" && (
          <small className="voice-status">正在请求麦克风权限…</small>
        )}
        {voiceState === "transcribing" && <small className="voice-status">正在识别语音…</small>}
        <small>Enter 发送 · Shift + Enter 换行</small>
      </div>
    </section>
  );
}

type VoiceState = "idle" | "requesting-permission" | "recording" | "transcribing" | "error";

function voiceLabel(state: VoiceState) {
  if (state === "recording") return "停止语音输入";
  if (state === "requesting-permission") return "正在请求麦克风权限";
  if (state === "transcribing") return "正在识别语音";
  return "开始语音输入";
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
