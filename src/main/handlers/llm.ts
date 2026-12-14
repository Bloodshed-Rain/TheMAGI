import { loadConfig } from "../../config.js";
import {
  getGamesOnDate,
  getSessionReport,
  setSessionReport,
  insertPracticePlan,
  listPracticePlans,
  setDrillCompletion,
  deletePracticePlan,
  listOracleMessages,
  appendOracleExchange,
  clearOracleMessages,
  getRecentGames,
} from "../../db.js";
import { callLLM, MODELS, getActiveModelId, getModelLabel, type ProviderId } from "../../llm.js";
import { llmQueue } from "../../llmQueue.js";
import {
  COACHING_PROMPT_VERSION,
  SYSTEM_PROMPT_SESSION,
  SYSTEM_PROMPT_PRACTICE,
  SYSTEM_PROMPT_ORACLE,
} from "../../pipeline/prompt.js";
import { archiveStudy } from "../../coachingArchive.js";
import { developmentContext, trainingView, type DevelopmentAction } from "../../coachingDevelopment.js";
import type { SafeHandleFn } from "../ipc.js";
import { getChatGPTClient } from "../chatgpt";
import { resolveLLMConfig } from "./analysis.js";
import { getDb } from "../../db.js";
import { indexTrainingHistory, readyArchiveStudy, writeCoaching } from "../../investigativeCoaching.js";

interface FetchedModel {
  id: string;
  label: string;
  provider: ProviderId;
}

const FETCH_TIMEOUT = 8000;

async function fetchWithTimeout(url: string, opts: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenRouterModels(): Promise<FetchedModel[]> {
  try {
    const res = await fetchWithTimeout("https://openrouter.ai/api/v1/models");
    if (!res.ok) return [];
    const json = (await res.json()) as { data: { id: string; name: string }[] };
    return json.data
      .filter((m) => !m.id.includes(":free") || m.id.endsWith(":free"))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((m) => ({ id: m.id, label: m.name, provider: "openrouter" as const }));
  } catch {
    return [];
  }
}

async function fetchGeminiModels(apiKey: string): Promise<FetchedModel[]> {
  try {
    const res = await fetchWithTimeout("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": apiKey },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      models: { name: string; displayName: string; supportedGenerationMethods: string[] }[];
    };
    return json.models
      .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m) => ({
        id: m.name.replace("models/", ""),
        label: m.displayName,
        provider: "gemini" as const,
      }));
  } catch {
    return [];
  }
}

async function fetchAnthropicModels(apiKey: string): Promise<FetchedModel[]> {
  try {
    const res = await fetchWithTimeout("https://api.anthropic.com/v1/models", {
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data: { id: string; display_name: string }[] };
    return json.data.map((m) => ({
      id: m.id,
      label: m.display_name || m.id,
      provider: "anthropic" as const,
    }));
  } catch {
    return [];
  }
}

async function fetchOpenAIModels(apiKey: string): Promise<FetchedModel[]> {
  try {
    const res = await fetchWithTimeout("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data: { id: string; owned_by: string }[] };
    return json.data
      .filter((m) => /^(gpt-|o[134]-|chatgpt-)/.test(m.id))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((m) => ({
        id: m.id,
        label: m.id,
        provider: "openai" as const,
      }));
  } catch {
    return [];
  }
}

function buildOracleContext(): string {
  const games = getRecentGames(20);
  if (games.length === 0) return "No games in DB yet.";
  const lines = games.map(
    (g, i) =>
      `${i + 1}. ${g.playerCharacter} vs ${g.opponentCharacter} (${g.opponentTag}) — ${g.result.toUpperCase()} | neutral ${(g.neutralWinRate * 100).toFixed(0)}%, l-cancel ${(g.lCancelRate * 100).toFixed(0)}%, conv ${(g.conversionRate * 100).toFixed(0)}%, dmg/op ${g.avgDamagePerOpening.toFixed(1)}, edge ${(g.edgeguardSuccessRate * 100).toFixed(0)}%`,
  );
  return `Recent games (newest first):\n${lines.join("\n")}`;
}

function coachingPlayer() {
  const config = loadConfig();
  const target = (config.connectCode || config.targetPlayer || "").trim().toLowerCase();
  if (target.includes("#")) return target;
  const matches = getDb()
    .prepare(
      "SELECT DISTINCT lower(trim(player_connect_code)) code FROM games WHERE lower(trim(player_tag))=? AND player_connect_code LIKE '%#%' LIMIT 2",
    )
    .all(target) as { code: string }[];
  return target && matches.length === 1 ? matches[0]!.code : "";
}

export function registerLlmHandlers(safeHandle: SafeHandleFn): void {
  safeHandle("coaching:training", async (_e, action?: DevelopmentAction) => {
    const player = coachingPlayer();
    if (!player) return null;
    const db = getDb();
    const coverage = action?.type === "discover" ? await indexTrainingHistory(player) : undefined;
    const result = await trainingView(db, player, action);
    return result && coverage ? { ...result, coverage } : result;
  });
  // Fetch OpenRouter models from main process (renderer is blocked by CSP)
  safeHandle("openrouter:models", async () => {
    const res = await fetchWithTimeout("https://openrouter.ai/api/v1/models");
    if (!res.ok) throw new Error(`OpenRouter API ${res.status}`);
    const json = (await res.json()) as { data: any[] };
    return json.data;
  });

  // Fetch models from each provider that has a configured key.
  // Providers without a key return an empty list so the UI can show
  // "configure key to load models".
  safeHandle("llm:fetch-all-models", async () => {
    const config = loadConfig();
    const openaiKey = config.apiKeys.openai || process.env.OPENAI_API_KEY;
    const openrouterKey = config.apiKeys.openrouter || process.env.OPENROUTER_API_KEY;
    const anthropicKey = config.apiKeys.anthropic || process.env.ANTHROPIC_API_KEY;
    const geminiKey = config.apiKeys.gemini || process.env.GEMINI_API_KEY;

    const fetches: Promise<FetchedModel[]>[] = [];
    const providers: ProviderId[] = [];
    if (config.activeProvider === "chatgpt") {
      fetches.push(
        getChatGPTClient()
          .listModels()
          .then((models) => models.map((model) => ({ ...model, provider: "chatgpt" as const })))
          .catch(() => []),
      );
      providers.push("chatgpt");
    }

    if (openaiKey) {
      fetches.push(fetchOpenAIModels(openaiKey));
      providers.push("openai");
    }
    if (openrouterKey) {
      fetches.push(fetchOpenRouterModels());
      providers.push("openrouter");
    }
    if (anthropicKey) {
      fetches.push(fetchAnthropicModels(anthropicKey));
      providers.push("anthropic");
    }
    if (geminiKey) {
      fetches.push(fetchGeminiModels(geminiKey));
      providers.push("gemini");
    }

    const results = await Promise.all(fetches);
    const byProvider: Record<string, FetchedModel[]> = {
      openai: [],
      chatgpt: [],
      azure: [],
      openrouter: [],
      anthropic: [],
      gemini: [],
      local: [{ id: "local", label: "Local Model (Ollama / LM Studio)", provider: "local" }],
    };
    for (let i = 0; i < providers.length; i++) {
      byProvider[providers[i]!] = results[i]!;
    }

    return byProvider;
  });

  // LLM models list — static fallback for the Settings UI
  safeHandle("llm:models", () => MODELS);
  safeHandle("llm:currentModel", () => {
    const config = loadConfig();
    const modelId = getActiveModelId(config);
    return { modelId, label: modelId ? getModelLabel(modelId) : "(none selected)" };
  });

  // Queue status — so UI can show "3 analyses pending..."
  safeHandle("queue:status", () => ({
    pending: llmQueue.pending,
    processing: llmQueue.isProcessing,
  }));

  // Per-day session report — cached in session_reports table so repeat calls
  // for the same date return instantly without re-spending LLM tokens.
  safeHandle("llm:analyzeSession", async (_e, date: string, force: boolean = false) => {
    const db = getDb();
    const cacheKey = (revision: string) => [date, COACHING_PROMPT_VERSION, revision].join("/");
    if (!force) {
      const cached = getSessionReport(cacheKey(archiveStudy(db, "day", date).revision));
      if (cached) return cached;
    }

    const games = getGamesOnDate(date);
    if (games.length === 0) return "No games found for that day.";

    const wins = games.filter((g) => g.result === "win").length;
    const losses = games.filter((g) => g.result === "loss").length;

    const summary = [
      `Date: ${date}`,
      `Games: ${games.length} (${wins}W-${losses}L)`,
      "",
      ...games.map(
        (g, i) =>
          `Game ${i + 1}: ${g.playerCharacter} vs ${g.opponentCharacter} (${g.opponentTag}) on ${g.stage} — ${g.result.toUpperCase()} ${g.playerFinalStocks}-${g.opponentFinalStocks} | neutral ${(g.neutralWinRate * 100).toFixed(0)}%, l-cancel ${(g.lCancelRate * 100).toFixed(0)}%, conv ${(g.conversionRate * 100).toFixed(0)}%, dmg/op ${g.avgDamagePerOpening.toFixed(1)}`,
      ),
    ].join("\n");

    const llmConfig = resolveLLMConfig();
    const day = await readyArchiveStudy(db, "day", date);
    const response = await writeCoaching(
      { systemPrompt: SYSTEM_PROMPT_SESSION, userPrompt: summary, config: llmConfig },
      day,
      undefined,
      { db, key: "daily" },
      undefined,
      "brief",
    );
    setSessionReport(cacheKey(day.revision), response);
    return response;
  });

  safeHandle("llm:generatePracticePlan", async (_e, weaknessSummary: string) => {
    const llmConfig = resolveLLMConfig();
    const player = coachingPlayer();
    const db = getDb();
    let training = player ? await trainingView(db, player) : null;
    if (player && !training?.active && !training?.suggestions.length && !training?.review) {
      await readyArchiveStudy(db, "career");
      training = await trainingView(db, player, { type: "discover" });
    }
    const trial = training?.active?.finding ?? training?.suggestions[0];
    const userPrompt = player
      ? JSON.stringify({
          primaryTrial: trial,
          reviewOnly: trial ? undefined : training?.review,
          development: developmentContext(db, player),
          background: weaknessSummary.slice(0, 4000),
        })
      : weaknessSummary;
    const raw = await llmQueue.enqueue(() =>
      callLLM({ systemPrompt: SYSTEM_PROMPT_PRACTICE, userPrompt, config: llmConfig }),
    );
    let parsed: unknown;
    try {
      const cleaned = raw
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "");
      parsed = JSON.parse(cleaned);
    } catch {
      throw new Error(`LLM returned non-JSON response: ${raw.slice(0, 140)}…`);
    }
    if (!parsed || typeof parsed !== "object") {
      throw new Error("LLM response missing required fields (name, drills[]).");
    }
    const candidate = parsed as { name?: unknown; drills?: unknown };
    const name = typeof candidate.name === "string" ? candidate.name.trim().slice(0, 120) : "";
    const drills = Array.isArray(candidate.drills)
      ? candidate.drills
          .filter(
            (drill): drill is { name: string; target: string } =>
              !!drill &&
              typeof drill === "object" &&
              typeof (drill as { name?: unknown }).name === "string" &&
              typeof (drill as { target?: unknown }).target === "string",
          )
          .map((drill) => ({ name: drill.name.trim().slice(0, 120), target: drill.target.trim().slice(0, 500) }))
          .filter((drill) => drill.name.length > 0 && drill.target.length > 0)
          .slice(0, 12)
      : [];
    if (!name || drills.length === 0) {
      throw new Error("LLM response missing required fields (name, drills[]).");
    }
    const focus = trial ?? training?.review;
    const cleanSummary = focus ? focus.cue + " · " + focus.experiment : weaknessSummary.trim().slice(0, 4000);
    return insertPracticePlan(name, cleanSummary || null, drills);
  });

  safeHandle("llm:listPracticePlans", () => listPracticePlans());

  safeHandle("llm:setDrillCompletion", (_e, drillId: number, completed: boolean) => {
    setDrillCompletion(drillId, completed);
    return true;
  });

  safeHandle("llm:deletePracticePlan", (_e, planId: number) => {
    deletePracticePlan(planId);
    return true;
  });

  safeHandle("llm:oracleListMessages", () => listOracleMessages());

  safeHandle("llm:oracleAsk", async (_e, text: string) => {
    const cleanText = text.trim().slice(0, 4000);
    if (!cleanText) throw new Error("Ask the Oracle a non-empty question.");
    const history = listOracleMessages();
    const dialog = [...history, { role: "user" as const, content: cleanText }]
      .slice(-20)
      .map((m) => `${m.role === "user" ? "User" : "Oracle"}: ${m.content}`)
      .join("\n\n");
    const context = buildOracleContext();
    const userPrompt = `${context}\n\n---\n\n${dialog}\n\nOracle:`;
    const llmConfig = resolveLLMConfig();
    const db = getDb();
    const response = await writeCoaching(
      { systemPrompt: SYSTEM_PROMPT_ORACLE, userPrompt, config: llmConfig },
      { ...(await readyArchiveStudy(db, "career")), kind: "oracle" },
      undefined,
      { db, key: "oracle" },
      cleanText,
    );
    return appendOracleExchange(cleanText, response);
  });

  safeHandle("llm:oracleClear", () => {
    clearOracleMessages();
    return true;
  });
}
