import { createHash } from "crypto";
import type { ObsRejection, ObsRemoteStatus, ObsReplayBufferState } from "../obsRemote";

// obs-websocket 5.x protocol, from its protocol reference
// (github.com/obsproject/obs-websocket, docs/generated/protocol.md).
const OP_HELLO = 0;
const OP_IDENTIFY = 1;
const OP_IDENTIFIED = 2;
const OP_EVENT = 5;
const OP_REQUEST = 6;
const OP_REQUEST_RESPONSE = 7;
const RPC_VERSION = 1;
/** EventSubscription::Outputs (1 << 6): replay-buffer state changes, nothing else. */
const EVENT_SUBSCRIPTION_OUTPUTS = 64;
const CLOSE_AUTHENTICATION_FAILED = 4009;
const CLOSE_UNSUPPORTED_RPC_VERSION = 4010;
/** "If you receive this code, you must not automatically reconnect." */
const CLOSE_SESSION_INVALIDATED = 4011;

/** The part of a WebSocket this client uses. */
export interface ObsSocket {
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface ObsRemoteTarget {
  enabled: boolean;
  host: string;
  port: number;
  password: string | null;
}

export interface ObsRemoteClientDeps {
  onStatus: (status: ObsRemoteStatus) => void;
  createSocket?: (url: string) => ObsSocket;
  /** Delay before trying again after OBS could not be reached or the connection dropped. */
  retryMs?: number;
  requestTimeoutMs?: number;
}

/** A request OBS answered with a failure, carrying its RequestStatus code. */
export class ObsRequestError extends Error {
  constructor(
    readonly requestType: string,
    readonly code: number,
    comment: string | undefined,
  ) {
    super(comment || `OBS refused ${requestType} (code ${code})`);
    this.name = "ObsRequestError";
  }
}

/**
 * The `authentication` string of the Identify message: base64(sha256(
 * base64(sha256(password + salt)) + challenge)). The password itself is never sent.
 */
export function obsAuthentication(password: string, salt: string, challenge: string): string {
  const secret = createHash("sha256")
    .update(password + salt)
    .digest("base64");
  return createHash("sha256")
    .update(secret + challenge)
    .digest("base64");
}

interface Pending {
  requestType: string;
  resolve: (data: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const sameTarget = (a: ObsRemoteTarget, b: ObsRemoteTarget) =>
  a.enabled === b.enabled && a.host === b.host && a.port === b.port && a.password === b.password;

/**
 * One connection to OBS's WebSocket server, kept open while remote control is
 * enabled. It reconnects when OBS is closed or not started yet, and stops
 * trying when OBS itself turns the connection down (wrong password, old
 * protocol, session ended from OBS) until the settings are saved again.
 */
export class ObsRemoteClient {
  private target: ObsRemoteTarget = { enabled: false, host: "", port: 0, password: null };
  private status: ObsRemoteStatus = { phase: "off" };
  private socket: ObsSocket | null = null;
  /** Bumped whenever the current socket is abandoned; stale callbacks compare against it. */
  private generation = 0;
  private identified = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pending = new Map<string, Pending>();
  private nextRequestId = 1;

  constructor(private readonly deps: ObsRemoteClientDeps) {}

  getStatus(): ObsRemoteStatus {
    return this.status;
  }

  isConnected(): boolean {
    return this.identified;
  }

  /** Apply settings. An unchanged target keeps its connection unless `force` is set. */
  configure(target: ObsRemoteTarget, force = false): void {
    if (!force && sameTarget(target, this.target)) return;
    this.target = { ...target };
    this.drop();
    if (!target.enabled) {
      this.setStatus({ phase: "off" });
      return;
    }
    this.connect();
  }

  dispose(): void {
    this.target = { ...this.target, enabled: false };
    this.drop();
    this.setStatus({ phase: "off" });
  }

  /** Send a request and resolve with its `responseData`. Rejects when not connected, on a failure status, or on timeout. */
  request(requestType: string, requestData?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const socket = this.socket;
    if (!socket || !this.identified) return Promise.reject(new Error("OBS is not connected."));
    const requestId = `magi-${this.nextRequestId++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`OBS did not answer ${requestType}.`));
      }, this.deps.requestTimeoutMs ?? 5000);
      timer.unref?.();
      this.pending.set(requestId, { requestType, resolve, reject, timer });
      try {
        socket.send(
          JSON.stringify({ op: OP_REQUEST, d: { requestType, requestId, ...(requestData ? { requestData } : {}) } }),
        );
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private setStatus(status: ObsRemoteStatus): void {
    this.status = status;
    this.deps.onStatus(status);
  }

  private where(): { host: string; port: number } {
    return { host: this.target.host, port: this.target.port };
  }

  private drop(): void {
    this.generation++;
    this.identified = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const socket = this.socket;
    this.socket = null;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("The connection to OBS closed."));
      this.pending.delete(id);
    }
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  }

  private retry(): void {
    this.drop();
    if (!this.target.enabled) return;
    this.setStatus({ phase: "unreachable", ...this.where() });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.target.enabled && !this.socket) this.connect(true);
    }, this.deps.retryMs ?? 5000);
    this.retryTimer.unref?.();
  }

  private reject(reason: ObsRejection): void {
    this.drop();
    this.setStatus({ phase: "rejected", ...this.where(), reason });
  }

  private connect(retrying = false): void {
    const generation = ++this.generation;
    const current = () => generation === this.generation;
    // A retry keeps saying "no answer" until OBS actually answers.
    if (!retrying) this.setStatus({ phase: "connecting", ...this.where() });
    let socket: ObsSocket;
    try {
      const create = this.deps.createSocket ?? ((url: string) => new WebSocket(url) as unknown as ObsSocket);
      socket = create(`ws://${this.target.host}:${this.target.port}`);
    } catch (error) {
      console.warn("[obs] Could not open the WebSocket:", error);
      this.retry();
      return;
    }
    this.socket = socket;
    socket.onmessage = (event) => {
      if (!current()) return;
      let message: { op?: unknown; d?: unknown };
      try {
        const parsed: unknown = JSON.parse(String(event.data));
        if (!parsed || typeof parsed !== "object") return;
        message = parsed;
      } catch {
        return;
      }
      const d = (message.d && typeof message.d === "object" ? message.d : {}) as Record<string, unknown>;
      if (message.op === OP_HELLO) this.onHello(socket, d);
      else if (message.op === OP_IDENTIFIED) this.onIdentified();
      else if (message.op === OP_EVENT) this.onEvent(d);
      else if (message.op === OP_REQUEST_RESPONSE) this.onResponse(d);
    };
    socket.onclose = (event) => {
      if (!current()) return;
      if (event.code === CLOSE_AUTHENTICATION_FAILED) this.reject("wrong-password");
      else if (event.code === CLOSE_UNSUPPORTED_RPC_VERSION) this.reject("unsupported");
      else if (event.code === CLOSE_SESSION_INVALIDATED) this.reject("kicked");
      else this.retry();
    };
    // A failed connection also closes; the close handler decides what happens next.
    socket.onerror = () => {};
  }

  private onHello(socket: ObsSocket, d: Record<string, unknown>): void {
    const auth = d.authentication as { challenge?: unknown; salt?: unknown } | undefined;
    const identify: Record<string, unknown> = {
      rpcVersion: RPC_VERSION,
      eventSubscriptions: EVENT_SUBSCRIPTION_OUTPUTS,
    };
    if (auth && typeof auth.challenge === "string" && typeof auth.salt === "string") {
      if (!this.target.password) return this.reject("password-required");
      identify.authentication = obsAuthentication(this.target.password, auth.salt, auth.challenge);
    }
    try {
      socket.send(JSON.stringify({ op: OP_IDENTIFY, d: identify }));
    } catch (error) {
      console.warn("[obs] Could not identify:", error);
      this.retry();
    }
  }

  private onIdentified(): void {
    this.identified = true;
    const generation = this.generation;
    this.setStatus({ phase: "connected", ...this.where(), obsVersion: null, replayBuffer: null });
    const patch = (change: { obsVersion?: string | null; replayBuffer?: ObsReplayBufferState }) => {
      if (generation !== this.generation || this.status.phase !== "connected") return;
      this.setStatus({ ...this.status, ...change });
    };
    void this.request("GetVersion")
      .then((data) => patch({ obsVersion: typeof data.obsVersion === "string" ? data.obsVersion : null }))
      .catch(() => {});
    void this.refreshReplayBuffer();
  }

  /** Ask OBS whether the replay buffer is running and record the answer in the status. */
  async refreshReplayBuffer(): Promise<void> {
    const generation = this.generation;
    let replayBuffer: ObsReplayBufferState;
    try {
      const data = await this.request("GetReplayBufferStatus");
      replayBuffer = data.outputActive === true ? "active" : "stopped";
    } catch (error) {
      // OBS answers with a failure status when no replay buffer is configured.
      if (!(error instanceof ObsRequestError)) return;
      replayBuffer = "unavailable";
    }
    if (generation !== this.generation || this.status.phase !== "connected") return;
    this.setStatus({ ...this.status, replayBuffer });
  }

  private onEvent(d: Record<string, unknown>): void {
    if (d.eventType !== "ReplayBufferStateChanged" || this.status.phase !== "connected") return;
    const data = (d.eventData ?? {}) as { outputActive?: unknown };
    this.setStatus({ ...this.status, replayBuffer: data.outputActive === true ? "active" : "stopped" });
  }

  private onResponse(d: Record<string, unknown>): void {
    const pending = typeof d.requestId === "string" ? this.pending.get(d.requestId) : undefined;
    if (!pending) return;
    this.pending.delete(d.requestId as string);
    clearTimeout(pending.timer);
    const status = (d.requestStatus ?? {}) as { result?: unknown; code?: unknown; comment?: unknown };
    if (status.result === true) {
      pending.resolve(
        (d.responseData && typeof d.responseData === "object" ? d.responseData : {}) as Record<string, unknown>,
      );
      return;
    }
    pending.reject(
      new ObsRequestError(
        pending.requestType,
        typeof status.code === "number" ? status.code : 0,
        typeof status.comment === "string" ? status.comment : undefined,
      ),
    );
  }
}
