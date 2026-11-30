import { getMainWindow } from "../state";
import { app } from "electron";
import { loadConfig, saveConfig, type Config } from "../../config.js";
import { type ProviderId } from "../../llmProviders.js";
import type { SafeHandleFn } from "../ipc.js";
import { publishLiveFeed } from "../liveFeed.js";

/** Convert apiKeys map to a redacted map: {providerId: true} for set, omit unset. */
function redactApiKeys(apiKeys: Partial<Record<ProviderId, string>>): Partial<Record<ProviderId, true>> {
  const redacted: Partial<Record<ProviderId, true>> = {};
  for (const [k, v] of Object.entries(apiKeys)) {
    if (v) redacted[k as ProviderId] = true;
  }
  return redacted;
}

/** What the renderer sees: secrets replaced by presence flags. */
type RedactedConfig = Omit<Config, "apiKeys" | "obsRemotePassword"> & {
  apiKeys: Partial<Record<ProviderId, true>>;
  /** `true` when a password is saved; the password itself stays in the main process. */
  obsRemotePassword?: true | null;
};

export function registerConfigHandlers(safeHandle: SafeHandleFn): void {
  safeHandle("app:version", () => app.getVersion());
  // Both reads and writes return only key-presence flags to the renderer.
  const redactConfig = (config: Config): RedactedConfig => {
    const { obsRemotePassword, ...rest } = config;
    return {
      ...rest,
      apiKeys: redactApiKeys(config.apiKeys),
      // Left out entirely when the stored config has no such field.
      ...(obsRemotePassword === undefined ? {} : { obsRemotePassword: obsRemotePassword ? true : null }),
    };
  };
  safeHandle("config:load", () => redactConfig(loadConfig()));
  safeHandle("config:save", (_e, config: Partial<Config>) => {
    // The renderer holds the presence flag, not the password: a flag (or anything
    // else that is not text) sent back must never be stored as the password.
    if ("obsRemotePassword" in config) {
      const password: unknown = config.obsRemotePassword;
      if (typeof password === "string") config = { ...config, obsRemotePassword: password || null };
      else if (password !== null) {
        const { obsRemotePassword: _flag, ...rest } = config;
        config = rest;
      }
    }
    const saved = saveConfig(config);
    if (Object.keys(config).some((key) => key.startsWith("cornerman"))) {
      try {
        getMainWindow()?.webContents.send("cornerman:settings-changed");
      } catch {
        /* Closing renderer. */
      }
    }
    publishLiveFeed({ type: "configSaved", keys: Object.keys(config) });
    return redactConfig(saved);
  });
}
