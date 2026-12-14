import { create } from "zustand";

type Message = Awaited<ReturnType<typeof window.clippi.oracleListMessages>>[number];
type Phase = "initial" | "loading" | "ready" | "asking" | "clearing" | "unavailable";

interface OracleState {
  open: boolean;
  unread: boolean;
  draft: string;
  messages: Message[];
  phase: Phase;
  question: string;
  failedQuestion: string | null;
  error: string | null;
  setOpen: (open: boolean) => void;
  setDraft: (draft: string) => void;
  load: () => Promise<void>;
  ask: (question: string) => Promise<void>;
  clear: () => Promise<void>;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// The launcher, full page and Play Mode share one exchange. A route change
// or a minimized window must never discard a draft or re-send a question.
export const useOracleStore = create<OracleState>((set, get) => ({
  open: false,
  unread: false,
  draft: "",
  messages: [],
  phase: "initial",
  question: "",
  failedQuestion: null,
  error: null,
  setOpen: (open) => set({ open, unread: false }),
  setDraft: (draft) => set({ draft }),
  load: async () => {
    if (get().phase !== "initial" && get().phase !== "unavailable") return;
    set({ phase: "loading", error: null });
    try {
      const messages = await window.clippi.oracleListMessages();
      set({ messages, phase: "ready" });
    } catch (error) {
      set({ phase: "unavailable", error: errorMessage(error) });
    }
  },
  ask: async (raw) => {
    const question = raw.trim();
    if (!question || get().phase !== "ready") return;
    const fromDock = get().open;
    set({ phase: "asking", question, draft: "", failedQuestion: null, error: null });
    try {
      const { user, assistant } = await window.clippi.oracleAsk(question);
      set((state) => ({
        messages: [...state.messages, user, assistant],
        phase: "ready",
        unread: fromDock && !state.open,
        question: "",
      }));
    } catch (error) {
      set({
        phase: "ready",
        draft: question,
        failedQuestion: question,
        question: "",
        error: errorMessage(error),
        unread: fromDock && !get().open,
      });
    }
  },
  clear: async () => {
    if (get().phase !== "ready") return;
    set({ phase: "clearing", error: null, failedQuestion: null });
    try {
      await window.clippi.oracleClear();
      set({ messages: [], phase: "ready", unread: false });
    } catch (error) {
      set({ phase: "ready", error: errorMessage(error) });
    }
  },
}));
