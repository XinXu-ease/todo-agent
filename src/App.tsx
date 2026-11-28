import { useRef, useState, type KeyboardEvent } from "react";
import type { ChatMessage, ConfirmationDecision, DisplayMessage } from "../shared/chat.ts";
import { requestReply, resolveConfirmation } from "./chat-client.ts";
import { ChatHistory } from "./ChatHistory.tsx";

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
    <div className="app">
      <header>
        <img src="/logo.png" alt="" />
        <strong>TokeNow</strong>
        <span>小明智能体</span>
      </header>
      <main>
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
      </main>
    </div>
  );
}

function toChatHistory(messages: DisplayMessage[]): ChatMessage[] {
  return messages.map(({ role, content }) => ({ role, content }));
}
