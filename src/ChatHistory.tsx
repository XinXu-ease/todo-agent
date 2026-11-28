import { useEffect, useRef } from "react";
import type { ConfirmationDecision, DisplayMessage } from "../shared/chat.ts";

const examplePrompts = ["提醒我买牛奶", "看看我的待办"];

interface ChatHistoryProps {
  messages: DisplayMessage[];
  pending: boolean;
  onSelectPrompt: (prompt: string) => void;
  onResolveConfirmation: (messageIndex: number, action: ConfirmationDecision) => void;
}

export function ChatHistory({
  messages,
  pending,
  onSelectPrompt,
  onResolveConfirmation,
}: ChatHistoryProps) {
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [messages, pending]);

  return (
    <div className="scroll" ref={viewport}>
      {messages.length === 0 ? (
        <section className="welcome">
          <img src="/logo.png" alt="" />
          <h1>小明智能体</h1>
          <p>今天有什么待办？</p>
          <div className="examples">
            {examplePrompts.map((prompt) => (
              <button key={prompt} onClick={() => onSelectPrompt(prompt)}>
                {prompt}
                <span aria-hidden="true">↗</span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="thread" role="log" aria-label="对话记录" aria-live="polite">
          {messages.map((message, index) => (
            <div key={index} className={`message ${message.role}`}>
              <small>{message.role === "user" ? "你" : "小明智能体"}</small>
              <div className="bubble">
                {!message.confirmation && message.content}
                {message.confirmation && (
                  <section className="confirmation" aria-label="相似任务确认">
                    <strong>发现可能重复的任务</strong>
                    <p className="proposed-task">
                      准备添加：{message.confirmation.proposedTitle}
                      {message.confirmation.proposedDueDate &&
                        ` · 到期 ${message.confirmation.proposedDueDate}`}
                    </p>
                    <ul>
                      {message.confirmation.similarTasks.map((task) => (
                        <li key={task.id}>
                          {task.done ? "✅" : "⏳"} {task.title}
                          {task.dueDate && ` · 到期 ${task.dueDate}`}
                        </li>
                      ))}
                    </ul>
                    <p>{message.confirmation.reason}</p>
                    {message.confirmationState === "available" ||
                    message.confirmationState === "pending" ? (
                      <div className="confirmation-actions">
                        <button
                          type="button"
                          className="secondary-action"
                          disabled={pending || message.confirmationState === "pending"}
                          onClick={() => onResolveConfirmation(index, "cancel")}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="primary-action"
                          disabled={pending || message.confirmationState === "pending"}
                          onClick={() => onResolveConfirmation(index, "confirm")}
                        >
                          仍然添加
                        </button>
                      </div>
                    ) : (
                      <p className="confirmation-result">
                        {message.confirmationState === "confirmed" ? "已确认添加" : "已取消添加"}
                      </p>
                    )}
                  </section>
                )}
              </div>
            </div>
          ))}
          {pending && <p role="status">正在回复…</p>}
        </div>
      )}
    </div>
  );
}
