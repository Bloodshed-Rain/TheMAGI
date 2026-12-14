import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "../src/renderer/App";
import { Library, Oracle as OraclePage, PlayMode } from "../src/renderer/pageRegistry";
import { useOracleStore } from "../src/renderer/stores/useOracleStore";
import { Oracle } from "../src/renderer/pages/Oracle";
import { OracleButton } from "../src/renderer/components/OracleDock";

// Zustand uses the initial snapshot during server rendering. Read the live
// snapshot for each static render to exercise the desktop client's view.
vi.mock("../src/renderer/stores/useOracleStore", async (importOriginal) => {
  const { useOracleStore: store } = await importOriginal<typeof import("../src/renderer/stores/useOracleStore")>();
  type Snapshot = ReturnType<typeof store.getState>;
  const snapshot = (select?: (s: Snapshot) => unknown) => (select ? select(store.getState()) : store.getState());
  return { useOracleStore: Object.assign(snapshot, store) };
});

const state = useOracleStore.getState;
const user = { id: 1, role: "user", content: "Which habits cost me stocks?", createdAt: "now" } as const;
const assistant = { id: 2, role: "assistant", content: "**Answer**", createdAt: "now" } as const;
const renderChat = () => renderToStaticMarkup(createElement(Oracle, { onMinimize: vi.fn() }));

describe("Oracle across pages", () => {
  const api = {
    oracleListMessages: vi.fn(),
    oracleAsk: vi.fn(),
    oracleClear: vi.fn(),
  };
  beforeEach(() => {
    useOracleStore.setState(useOracleStore.getInitialState(), true);
    vi.stubGlobal("window", Object.assign(new EventTarget(), { clippi: api }));
    vi.stubGlobal("navigator", { platform: "Win32" });
    api.oracleListMessages.mockResolvedValue([]);
    api.oracleAsk.mockResolvedValue({ user, assistant });
    api.oracleClear.mockResolvedValue(true);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it("keeps the Library filter mounted and shares the chat with the Play Mode toolbar", async () => {
    await Promise.all([Library.preload(), OraclePage.preload(), PlayMode.preload()]);
    const client = new QueryClient();
    const render = (path: string) =>
      renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client },
          createElement(MemoryRouter, { initialEntries: [path] }, createElement(App)),
        ),
      );
    const path = "/library?player=Roy&highlight=roy-counter";
    expect(render(path)).toContain('id="oracle-launcher"');
    state().setOpen(true);
    await state().load();
    state().setDraft("What happened in this set?");
    const library = render(path);
    expect(library).toContain('id="oracle-dock"');
    expect(library).toMatch(/<option [^>]*value="roy-counter"[^>]*selected/);
    expect(library).toContain("What happened in this set?");
    const play = render("/play");
    expect(play).toContain("oracle-toolbar");
    expect(play).toContain("oracle-play-dock");
    expect(play).toContain("What happened in this set?");
    client.clear();
  });

  it("keeps drafts across minimization and loads the same saved conversation only once", async () => {
    state().setOpen(true);
    await Promise.all([state().load(), state().load()]);
    expect(api.oracleListMessages).toHaveBeenCalledTimes(1);
    expect(renderChat()).toContain("Ask about your games");
    state().setDraft("My draft");
    state().setOpen(false);
    expect(renderToStaticMarkup(createElement(OracleButton))).toContain("Ask Oracle");
    state().setOpen(true);
    expect(renderChat()).toContain("My draft");
    expect(renderToStaticMarkup(createElement(OracleButton, { toolbar: true }))).toContain('aria-expanded="true"');
  });

  it("continues one in-flight question, signals a reply and clears the signal on reopen", async () => {
    state().setOpen(true);
    await state().load();
    const pending = state().ask(user.content);
    expect(renderChat()).toContain(user.content);
    void state().ask("Duplicate");
    void state().clear();
    state().setOpen(false);
    await pending;
    expect(api.oracleAsk).toHaveBeenCalledTimes(1);
    expect(api.oracleClear).not.toHaveBeenCalled();
    expect(state().unread).toBe(true);
    expect(renderToStaticMarkup(createElement(OracleButton))).toContain('data-unread="true"');
    state().setOpen(true);
    expect(state().unread).toBe(false);
    expect(renderChat()).toContain("<strong>Answer</strong>");
    expect(state().messages).toEqual([user, assistant]);
    await state().clear();
    expect(state().messages).toEqual([]);
  });

  it("allows retrying failed history loads and restores failed questions", async () => {
    api.oracleListMessages.mockRejectedValueOnce(new Error("History unavailable"));
    await state().load();
    expect(renderChat()).toContain("Retry");
    await state().load();
    api.oracleAsk.mockRejectedValueOnce(new Error("Disconnected"));
    await state().ask(user.content);
    expect(state().draft).toBe(user.content);
    expect(renderChat()).toContain("Disconnected");
    expect(renderChat()).toContain("Retry");
    await state().ask(state().draft);
    expect(state().messages).toEqual([user, assistant]);
    expect(state().error).toBeNull();
    expect(state().draft).toBe("");
  });
});
