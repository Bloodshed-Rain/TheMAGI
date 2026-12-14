import { useEffect, useRef } from "react";
import { ArrowUp, ArrowUpRight, Minus, Trash2 } from "lucide-react";
import Markdown from "react-markdown";
import { OracleIcon } from "../components/NavIcons";
import { useOracleStore } from "../stores/useOracleStore";

const STARTER_PROMPTS = [
  "Why am I losing to Fox lately?",
  "Where is my edgeguard weakest?",
  "What's my biggest neutral leak?",
  "How can I convert more openings?",
];

function Message({ role, content }: { role: "user" | "assistant"; content: string }) {
  return (
    <article className={"oracle-message oracle-message-" + role} aria-label={role === "user" ? "You" : "Oracle"}>
      {role === "assistant" && <OracleIcon size={24} />}
      <div className="oracle-body">
        <Markdown>{content}</Markdown>
      </div>
    </article>
  );
}

export function Oracle({ onMinimize }: { onMinimize?: () => void }) {
  const { messages, draft, setDraft, question, failedQuestion, phase, error, load, ask, clear } = useOracleStore();
  const input = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const ready = phase === "ready";
  const loading = phase === "initial" || phase === "loading";

  useEffect(() => {
    void load();
    input.current?.focus({ preventScroll: true });
  }, [load]);

  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, phase]);

  function submit(text: string) {
    void ask(text);
    input.current?.focus({ preventScroll: true });
  }

  return (
    <div className={onMinimize ? "oracle-chat" : "oracle-chat oracle-page"}>
      <header className="oracle-header">
        <OracleIcon size={30} />
        <h2>MAGI Oracle</h2>
        {messages.length > 0 && (
          <button
            type="button"
            className="oracle-tool"
            aria-label="Clear Oracle history"
            title="Clear history"
            disabled={!ready}
            onClick={() => {
              if (confirm("Clear Oracle conversation history?")) void clear();
            }}
          >
            <Trash2 size={16} />
          </button>
        )}
        {onMinimize && (
          <button
            type="button"
            className="oracle-tool"
            aria-label="Minimize Oracle"
            title="Minimize (Esc)"
            onClick={onMinimize}
          >
            <Minus size={19} />
          </button>
        )}
      </header>
      <div className="oracle-scroll" ref={scroll} role="log" aria-label="Oracle conversation">
        {loading && <div className="spinner" />}
        {messages.length === 0 && !question && ready && !error && (
          <div className="oracle-welcome">
            <OracleIcon size={58} />
            <h3>Ask about your games</h3>
            <p>Explore your replays, matchups and habits.</p>
            <div className="oracle-starters">
              {STARTER_PROMPTS.map((prompt) => (
                <button type="button" key={prompt} disabled={!!draft.trim()} onClick={() => submit(prompt)}>
                  {prompt}
                  <ArrowUpRight size={15} />
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <Message key={m.id} role={m.role} content={m.content} />
        ))}
        {question && (
          <>
            <Message role="user" content={question} />
            <div role="status" className="oracle-thinking">
              <OracleIcon size={24} />
              Thinking…
            </div>
          </>
        )}
        {error && (
          <div role="alert" className="oracle-error">
            {error}
            {failedQuestion === draft && (
              <button className="btn" onClick={() => submit(draft)}>
                Retry
              </button>
            )}
            {phase === "unavailable" && (
              <button className="btn" onClick={() => void load()}>
                Retry
              </button>
            )}
          </div>
        )}
      </div>
      <form
        className="oracle-composer"
        onSubmit={(event) => {
          event.preventDefault();
          submit(draft);
        }}
      >
        <textarea
          aria-label="Ask Oracle"
          ref={input}
          className="oracle-input"
          placeholder="Ask Oracle…"
          rows={2}
          maxLength={4000}
          value={draft}
          readOnly={phase === "asking"}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (ready) submit(draft);
            }
          }}
        />
        <button
          type="submit"
          className="oracle-submit"
          disabled={!ready || !draft.trim()}
          aria-label="Send question"
          title="Send (Enter)"
        >
          <ArrowUp size={18} strokeWidth={2.4} />
        </button>
      </form>
    </div>
  );
}
