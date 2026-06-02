import { EventEmitter } from "node:events";
import { nanoid } from "nanoid";
import type { AppConfig } from "../config.js";
import { CodexAdapter } from "../codex/CodexAdapter.js";
import type { JsonStore } from "../store/jsonStore.js";
import type { AgentAdapter, RunRecord, RuntimeEvent, StartRunInput } from "../types.js";
import { nowIso, titleFromPrompt } from "../utils/text.js";

export class RunManager extends EventEmitter {
  private adapters = new Map<string, AgentAdapter & EventEmitter>();

  constructor(
    private readonly config: AppConfig,
    private readonly store: JsonStore,
  ) {
    super();
  }

  async startRun(input: StartRunInput): Promise<RunRecord> {
    const createdAt = nowIso();
    const run: RunRecord = {
      id: nanoid(10),
      agent: input.agent,
      machine: input.machine,
      status: "starting",
      createdAt,
      updatedAt: createdAt,
      guildId: input.target.guildId,
      channelId: input.target.channelId,
      threadId: input.target.threadId,
      starterMessageId: input.target.starterMessageId,
      cwd: input.cwd,
      title: titleFromPrompt(input.prompt),
    };
    await this.store.createRun(run);
    return run;
  }

  async beginRun(runId: string, prompt: string): Promise<void> {
    const run = await this.store.getRun(runId);
    if (!run) throw new Error(`Unknown run ${runId}`);
    const adapter = this.createAdapter(run);
    this.adapters.set(run.id, adapter);
    adapter.on("runtimeEvent", (event: RuntimeEvent) => this.emit("runtimeEvent", event));
    void adapter
      .start(prompt)
      .then(async (result) => {
        await this.store.updateRun(run.id, {
          ...(result.providerThreadId ? { providerThreadId: result.providerThreadId } : {}),
          ...(result.turnId ? { providerTurnId: result.turnId } : {}),
          updatedAt: nowIso(),
        });
      })
      .catch(async (error) => {
        const message = error instanceof Error ? error.message : String(error);
        await this.store.updateRun(run.id, {
          status: "failed",
          lastError: message,
          updatedAt: nowIso(),
        });
        this.emit("runtimeEvent", {
          type: "runtime.error",
          runId: run.id,
          title: "Run failed",
          detail: message,
          createdAt: nowIso(),
        } satisfies RuntimeEvent);
      });
  }

  async continueRun(run: RunRecord, prompt: string): Promise<void> {
    let adapter = this.adapters.get(run.id);
    if (!adapter) {
      adapter = this.createAdapter(run);
      this.adapters.set(run.id, adapter);
      adapter.on("runtimeEvent", (event: RuntimeEvent) => this.emit("runtimeEvent", event));
      if (run.agent === "codex") {
        await (adapter as CodexAdapter).start(prompt);
        return;
      }
    }
    await this.store.updateRun(run.id, { status: "running", updatedAt: nowIso() });
    await adapter.send(prompt);
  }

  async stopRun(runId: string): Promise<void> {
    const adapter = this.adapters.get(runId);
    await adapter?.stop();
    this.adapters.delete(runId);
    await this.store.updateRun(runId, { status: "stopped", updatedAt: nowIso() });
  }

  private createAdapter(run: RunRecord): AgentAdapter & EventEmitter {
    if (run.agent === "codex") {
      return new CodexAdapter(this.config, run.id, run.cwd, run.providerThreadId);
    }
    throw new Error(`${run.agent} adapter is not implemented yet.`);
  }
}
