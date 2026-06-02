import { EventEmitter } from "node:events";
import readline from "node:readline";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export interface JsonRpcNotification {
  method: string;
  params?: unknown;
}

export interface JsonRpcRequest {
  id: string | number;
  method: string;
  params?: unknown;
}

export class JsonRpcProcess extends EventEmitter {
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<string, PendingRequest>();

  constructor(
    private readonly command: string,
    private readonly args: string[],
    private readonly cwd: string,
  ) {
    super();
  }

  start(): void {
    if (this.child) return;
    this.child = spawn(this.command, this.args, {
      cwd: this.cwd,
      env: process.env,
      stdio: "pipe",
    });
    const rl = readline.createInterface({ input: this.child.stdout });
    rl.on("line", (line) => this.handleLine(line));
    this.child.stderr.on("data", (chunk) => {
      this.emit("stderr", String(chunk));
    });
    this.child.on("error", (error) => this.emit("error", error));
    this.child.on("exit", (code, signal) => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(`JSON-RPC process exited before response (code=${code}, signal=${signal})`));
      }
      this.pending.clear();
      this.emit("exit", code, signal);
    });
  }

  request(method: string, params?: unknown, timeoutMs = 120_000): Promise<unknown> {
    if (!this.child?.stdin.writable) {
      throw new Error("JSON-RPC process is not running.");
    }
    const id = this.nextId++;
    const key = String(id);
    const payload = { jsonrpc: "2.0", id, method, params };
    const promise = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(key);
        reject(new Error(`${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(key, { resolve, reject, timer });
    });
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
    return promise;
  }

  respond(id: string | number, result: unknown): void {
    if (!this.child?.stdin.writable) return;
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
  }

  notify(method: string, params?: unknown): void {
    if (!this.child?.stdin.writable) return;
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  stop(): void {
    this.child?.kill("SIGTERM");
    this.child = null;
  }

  private handleLine(line: string): void {
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      this.emit("protocolError", `Invalid JSON from app-server: ${line.slice(0, 200)}`);
      return;
    }
    if (!msg || typeof msg !== "object") return;
    const record = msg as Record<string, unknown>;
    if ("id" in record && "method" in record) {
      this.emit("request", record as unknown as JsonRpcRequest);
      return;
    }
    if ("method" in record) {
      this.emit("notification", record as unknown as JsonRpcNotification);
      return;
    }
    if ("id" in record) {
      const key = String(record.id);
      const pending = this.pending.get(key);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(key);
      const error = record.error as { message?: string } | undefined;
      if (error?.message) {
        pending.reject(new Error(error.message));
      } else {
        pending.resolve(record.result);
      }
    }
  }
}
