import { describe, expect, it, vi } from "vitest";
import { chatGPTTransport } from "../src/chatgptTransport";
import { CHATGPT_RESOURCE } from "../src/chatgptOAuth";

const url = CHATGPT_RESOURCE + "/responses";
const failed = (code: string) =>
  new TypeError("fetch failed", { cause: Object.assign(new Error("private"), { code }) });

describe("ChatGPT desktop transport", () => {
  it.each(["ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED"])(
    "uses the desktop connection once after %s, with the same request and deadline",
    async (code) => {
      const primary = vi.fn().mockRejectedValue(failed(code));
      const desktop = vi.fn().mockResolvedValue(new Response("report"));
      const init = {
        method: "POST",
        body: "test",
        headers: { Authorization: "Bearer placeholder" },
        signal: AbortSignal.timeout(3000),
      };
      const answer = await chatGPTTransport(primary, desktop)(url, init);
      expect(await answer.text()).toBe("report");
      expect(primary).toHaveBeenCalledOnce();
      expect(primary.mock.calls[0]![1].headers.get("connection")).toBe("close");
      expect(primary.mock.calls[0]![1].headers.get("authorization")).toBe(init.headers.Authorization);
      expect(desktop).toHaveBeenCalledOnce();
      expect(desktop).toHaveBeenCalledWith(url, { ...init, credentials: "omit", redirect: "error" });
    },
  );

  it("handles aggregate address failures, including mixed IPv4 and IPv6", async () => {
    const cause = new AggregateError([failed("ENETUNREACH"), failed("ECONNREFUSED")]);
    const primary = vi.fn().mockRejectedValue(new TypeError("fetch failed", { cause }));
    const desktop = vi.fn().mockRejectedValue(new Error("net::ERR_NAME_NOT_RESOLVED"));
    await expect(chatGPTTransport(primary, desktop)(url)).rejects.toThrow(/resolve api.openai.com/);
    expect(desktop).toHaveBeenCalledOnce();
  });

  it.each(["CERT_HAS_EXPIRED", "ECONNRESET", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT"])(
    "does not repeat a potentially submitted or TLS-failed request after %s",
    async (code) => {
      const desktop = vi.fn();
      const send = chatGPTTransport(vi.fn().mockRejectedValue(failed(code)), desktop);
      const message = await send(url).catch((error) => error.message);
      expect(message).toContain("api.openai.com");
      expect(message).not.toMatch(/private|fetch failed/);
      expect(desktop).not.toHaveBeenCalled();
    },
  );

  it("does not repeat requests after HTTP errors or cancellation", async () => {
    const primary = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockRejectedValue(failed("ENOTFOUND"));
    const desktop = vi.fn();
    const send = chatGPTTransport(primary, desktop);
    expect((await send(url)).status).toBe(429);
    await expect(send(url, { signal: AbortSignal.abort() })).rejects.toThrow();
    expect(desktop).not.toHaveBeenCalled();
  });
});
