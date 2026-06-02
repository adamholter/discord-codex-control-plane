import type { Client, Message, ThreadChannel } from "discord.js";
import { AttachmentBuilder } from "discord.js";
import type { JsonStore } from "../store/jsonStore.js";
import type { RunRecord, RuntimeEvent } from "../types.js";
import { truncateDiscord } from "../utils/text.js";

interface RenderState {
  assistantText: string;
  workLines: string[];
}

export class DiscordRenderer {
  private states = new Map<string, RenderState>();

  constructor(
    private readonly client: Client,
    private readonly store: JsonStore,
  ) {}

  async initializeRunMessages(run: RunRecord): Promise<void> {
    this.states.set(run.id, {
      assistantText: "",
      workLines: ["queued"],
    });
    await this.store.updateRun(run.id, { workLogLines: ["queued"], updatedAt: new Date().toISOString() });
  }

  async render(event: RuntimeEvent): Promise<void> {
    const run = await this.store.getRun(event.runId);
    if (!run) return;
    const state = this.getState(run);

    switch (event.type) {
      case "assistant.delta":
        state.assistantText += event.delta;
        return;
      case "assistant.completed":
        if (event.text && state.assistantText.length === 0) state.assistantText = event.text;
        return;
      case "tool.started":
      case "tool.updated":
      case "tool.completed":
        state.workLines.push(formatToolEvent(event));
        await this.persistWorkLog(run.id, state);
        return;
      case "approval.requested":
      case "approval.resolved":
      case "task.progress":
      case "runtime.warning":
      case "runtime.error":
        state.workLines.push(formatInfoEvent(event));
        await this.persistWorkLog(run.id, state);
        return;
      case "plan.updated":
        state.workLines.push(`plan: ${event.steps.map((step) => `${step.status}:${step.step}`).join(" | ")}`);
        await this.persistWorkLog(run.id, state);
        return;
      case "turn.started":
        await this.store.updateRun(run.id, {
          status: "running",
          ...(event.turnId ? { providerTurnId: event.turnId } : {}),
          updatedAt: event.createdAt,
        });
        state.workLines.push(`turn started${event.turnId ? ` ${event.turnId}` : ""}`);
        await this.persistWorkLog(run.id, state);
        return;
      case "turn.completed": {
        state.workLines.push(event.status === "completed" ? "turn completed" : `turn ${event.status}: ${event.error ?? ""}`.trim());
        await this.store.updateRun(run.id, {
          status: event.status === "completed" ? "completed" : "failed",
          ...(event.error ? { lastError: event.error } : {}),
          workLogLines: state.workLines.slice(-120),
          updatedAt: event.createdAt,
        });
        await this.postFinalMessage(run.id, state, event);
        return;
      }
    }
  }

  private getState(run: RunRecord): RenderState {
    const existing = this.states.get(run.id);
    if (existing) return existing;
    const state: RenderState = {
      assistantText: "",
      workLines: run.workLogLines ?? [],
    };
    this.states.set(run.id, state);
    return state;
  }

  private async persistWorkLog(runId: string, state: RenderState): Promise<void> {
    await this.store.updateRun(runId, { workLogLines: state.workLines.slice(-120), updatedAt: new Date().toISOString() });
  }

  private async postFinalMessage(
    runId: string,
    state: RenderState,
    event: Extract<RuntimeEvent, { type: "turn.completed" }>,
  ): Promise<void> {
    const run = await this.store.getRun(runId);
    if (!run) return;
    const thread = await this.fetchThread(run.threadId);
    if (event.status === "completed") {
      const body = state.assistantText.trim() || "(Codex completed without a final message.)";
      const message = run.assistantMessageId
        ? await this.fetchMessage(run.threadId, run.assistantMessageId)
        : await thread.send(truncateDiscord(body, 1800));
      if (message.content !== body) await editLargeMessage(message, body);
      if (!run.assistantMessageId) {
        await this.store.updateRun(run.id, { assistantMessageId: message.id, updatedAt: event.createdAt });
      }
      return;
    }
    await thread.send(`Run ended with status \`${event.status}\`${event.error ? `: ${truncateDiscord(event.error, 800)}` : "."}`);
  }

  private async fetchThread(threadId: string): Promise<ThreadChannel> {
    const channel = await this.client.channels.fetch(threadId);
    if (!channel?.isThread()) throw new Error(`Discord channel ${threadId} is not a thread.`);
    return channel;
  }

  private async fetchMessage(threadId: string, messageId: string): Promise<Message> {
    const thread = await this.fetchThread(threadId);
    return thread.messages.fetch(messageId);
  }
}

function formatToolEvent(event: Extract<RuntimeEvent, { type: "tool.started" | "tool.updated" | "tool.completed" }>): string {
  const verb = event.type.replace("tool.", "");
  const status = event.status ? ` [${event.status}]` : "";
  const detail = event.detail ? ` - ${event.detail.replace(/\s+/g, " ").slice(0, 500)}` : "";
  return `${verb}: ${event.title}${status}${detail}`;
}

function formatInfoEvent(
  event: Extract<
    RuntimeEvent,
    { type: "approval.requested" | "approval.resolved" | "task.progress" | "runtime.warning" | "runtime.error" }
  >,
): string {
  const detail = event.detail ? ` - ${event.detail.replace(/\s+/g, " ").slice(0, 700)}` : "";
  return `${event.type}: ${event.title}${detail}`;
}

async function editLargeMessage(message: Message, content: string): Promise<void> {
  if (content.length <= 2000) {
    await message.edit({ content, files: [] });
    return;
  }
  const attachment = new AttachmentBuilder(Buffer.from(content), { name: "message.txt" });
  await message.edit({ content: `${truncateDiscord(content, 1800)}\n\nFull text attached.`, files: [attachment] });
}
