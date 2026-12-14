import { useEffect } from "react";
import { useOracleStore } from "../stores/useOracleStore";
import Markdown from "react-markdown";

export function PlayOracle() {
  const { messages, draft: question, setDraft: setQuestion, ask, phase, error, load } = useOracleStore();
  const busy = phase !== "ready";
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="play-oracle">
      <div className="play-conversation" aria-live="polite">
        {!messages.length && (
          <p className="helper-text">Ask about your recent games, a matchup, or your next adjustment.</p>
        )}
        {messages.slice(-8).map((message) => (
          <article className="analysis-text" key={message.id}>
            <small>{message.role === "user" ? "You" : "MAGI"}</small>
            <Markdown>{message.content}</Markdown>
          </article>
        ))}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void ask(question);
        }}
      >
        <label className="form-field">
          Ask the Oracle
          <textarea
            rows={3}
            readOnly={phase === "asking"}
            value={question}
            maxLength={4000}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="What should I focus on next?"
          />
        </label>
        <button className="btn btn-primary" disabled={busy || !question.trim()}>
          {phase === "asking" ? "Thinking…" : "Ask MAGI"}
        </button>
      </form>
      {error && (
        <p role="alert" className="error-text">
          {error}
          {phase === "unavailable" && (
            <button className="btn" onClick={() => void load()}>
              Retry
            </button>
          )}
        </p>
      )}
    </div>
  );
}
