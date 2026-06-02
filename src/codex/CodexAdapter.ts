import { EventEmitter } from "node:events";
import type { AppConfig } from "../config.js";
import type { AgentAdapter, RuntimeEvent } from "../types.js";
import { JsonRpcProcess, type JsonRpcNotification, type JsonRpcRequest } from "./jsonRpc.js";
import { mapCodexNotification, mapCodexRequest } from "./eventMapper.js";

function readThreadId(response: unknown): string | undefined {
  const record = response && typeof response === "object" ? (response as Record<string, unknown>) : undefined;
  const thread = record?.thread && typeof record.thread === "object" ? (record.thread as Record<string, unknown>) : undefined;
  return typeof thread?.id === "string"
    ? thread.id
    : typeof record?.threadId === "string"
      ? record.threadId
      : undefined;
}

function readTurnId(response: unknown): string | undefined {
  const record = response && typeof response === "object" ? (response as Record<string, unknown>) : undefined;
  const turn = record?.turn && typeof record.turn === "object" ? (record.turn as Record<string, unknown>) : undefined;
  return typeof turn?.id === "string" ? turn.id : undefined;
}

export class CodexAdapter extends EventEmitter implements AgentAdapter {
  private rpc: JsonRpcProcess | null = null;
  private providerThreadId: string | undefined;
  private stopping = false;

  constructor(
    private readonly config: AppConfig,
    private readonly runId: string,
    private readonly cwd: string,
    providerThreadId?: string,
  ) {
    super();
    this.providerThreadId = providerThreadId;
  }

  async start(prompt: string): Promise<{ providerThreadId?: string; turnId?: string }> {
    this.startProcess();
    const threadParams = {
      cwd: this.cwd,
      model: this.config.CODEX_MODEL,
      experimentalRawEvents: false,
      sandboxMode: "danger-full-access",
      approvalPolicy: "never",
    };
    await this.rpc!.request("initialize", {
      clientInfo: {
        name: "discord_agent_control_plane",
        title: "Discord Agent Control Plane",
        version: "0.1.0",
      },
      capabilities: {
        experimentalApi: true,
      },
    });
    this.rpc!.notify("initialized");
    const threadResponse = this.providerThreadId
      ? await this.rpc!.request("thread/resume", { ...threadParams, threadId: this.providerThreadId })
      : await this.rpc!.request("thread/start", threadParams);
    this.providerThreadId = readThreadId(threadResponse);
    if (!this.providerThreadId) throw new Error("Codex did not return a provider thread id.");
    const turn = await this.send(prompt);
    return { providerThreadId: this.providerThreadId, ...(turn.turnId ? { turnId: turn.turnId } : {}) };
  }

  async send(prompt: string): Promise<{ turnId?: string }> {
    if (!this.rpc || !this.providerThreadId) throw new Error("Codex session is not started.");
    const response = await this.rpc.request("turn/start", {
      threadId: this.providerThreadId,
      input: [{ type: "text", text: prompt, text_elements: [] }],
      model: this.config.CODEX_MODEL,
      effort: this.config.CODEX_EFFORT,
    });
    const turnId = readTurnId(response);
    return { ...(turnId ? { turnId } : {}) };
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.rpc?.stop();
    this.rpc = null;
  }

  private startProcess(): void {
    if (this.rpc) return;
    this.rpc = new JsonRpcProcess(this.config.CODEX_BIN, ["app-server", "--listen", "stdio://"], this.cwd);
    this.rpc.on("notification", (notification: JsonRpcNotification) => {
      for (const event of mapCodexNotification(this.runId, notification.method, notification.params)) {
        this.emitRuntimeEvent(event);
      }
    });
    this.rpc.on("request", (request: JsonRpcRequest) => {
      for (const event of mapCodexRequest(this.runId, request.method, request.id, request.params)) {
        this.emitRuntimeEvent(event);
      }
      // The daemon runs with approvalPolicy=never. For unsupported provider-side
      // requests, resolve with an empty object so Codex can fail gracefully instead
      // of hanging the Discord thread forever.
      if (request.method === "item/tool/requestUserInput") return;
      this.rpc?.respond(request.id, {});
    });
    this.rpc.on("stderr", (chunk: string) => {
      const trimmed = chunk.trim();
      if (!trimmed) return;
      if (!/\b(WARN|ERROR)\b/i.test(trimmed)) {
        return;
      }
      this.emitRuntimeEvent({
        type: "runtime.warning",
        runId: this.runId,
        title: "Codex stderr",
        detail: trimmed,
        createdAt: new Date().toISOString(),
      });
    });
    this.rpc.on("exit", (code: number | null, signal: NodeJS.Signals | null) => {
      if (this.stopping) {
        this.stopping = false;
        return;
      }
      this.emitRuntimeEvent({
        type: code === 0 ? "runtime.warning" : "runtime.error",
        runId: this.runId,
        title: "Codex app-server exited",
        detail: `code=${code ?? "null"} signal=${signal ?? "null"}`,
        createdAt: new Date().toISOString(),
      });
    });
    this.rpc.start();
  }

  private emitRuntimeEvent(event: RuntimeEvent): void {
    this.emit("runtimeEvent", event);
  }
}
