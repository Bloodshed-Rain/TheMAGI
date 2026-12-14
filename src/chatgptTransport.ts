// Retry only when a connection could not be established. A reset, an HTTP
// error, or an interrupted stream may mean the server already accepted the
// request. Never replay those requests or rotate a refresh token twice.
const CONNECT_FAILURES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function connectionCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return;
  const cause = error.cause ?? error;
  if (cause instanceof AggregateError) {
    const codes = cause.errors.map(connectionCode);
    return codes.length && codes.every((code) => code && CONNECT_FAILURES.has(code)) ? codes[0] : undefined;
  }
  if (typeof cause === "object" && cause && "code" in cause && typeof cause.code === "string") return cause.code;
  return error.message.match(/net::(ERR_[A-Z_]+)/)?.[1];
}

function requestError(error: unknown, host: string): Error {
  const code = connectionCode(error);
  if (error instanceof Error && error.name === "AbortError") return error;
  if (error instanceof Error && error.name === "TimeoutError") {
    return new Error(`ChatGPT timed out waiting for ${host}. Try again.`);
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ERR_NAME_NOT_RESOLVED") {
    return new Error(`MAGI could not resolve ${host}. Check your network or DNS settings and try again.`);
  }
  if (code && /CERT|TLS|SSL/.test(code)) {
    return new Error(`MAGI could not verify the secure connection to ${host}. Check your clock and network settings.`);
  }
  const detail = code && /^[A-Z_0-9]{2,50}$/.test(code) ? ` (${code})` : "";
  return new Error(`MAGI could not reach ChatGPT at ${host}${detail}. Check your connection and try again.`);
}

/** Both transports use the same endpoint, credentials, abort signal and deadline. */
export function chatGPTTransport(primary: typeof fetch, desktop: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const options: RequestInit = { ...init, redirect: "error", credentials: "omit" };
    try {
      // The planner and report are consecutive POSTs separated by the queue.
      // Don't reuse a planner socket that may have closed in the meantime.
      if (url.pathname === "/v1/responses" && options.method === "POST") {
        const headers = new Headers(options.headers);
        headers.set("Connection", "close");
        return await primary(input, { ...options, headers });
      }
      return await primary(input, options);
    } catch (error) {
      if (init?.signal?.aborted) throw requestError(init.signal.reason, url.hostname);
      const code = connectionCode(error);
      if (!code || !CONNECT_FAILURES.has(code) || input instanceof Request) {
        throw requestError(error, url.hostname);
      }
      try {
        return await desktop(input, options);
      } catch (retryError) {
        throw requestError(retryError, url.hostname);
      }
    }
  };
}
