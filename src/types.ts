export type AgentKind = "codex" | "claude" | "antigravity";
export type RunStatus = "queued" | "starting" | "running" | "waiting" | "completed" | "failed" | "stopped";

export interface RunRecord {
  id: string;
  agent: AgentKind;
  machine: string;
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  guildId: string;
  channelId: string;
  threadId: string;
  starterMessageId: string;
  assistantMessageId?: string;
  workLogMessageId?: string;
  providerThreadId?: string;
  providerTurnId?: string;
  cwd: string;
  title: string;
  lastError?: string;
  workLogLines?: string[];
}

export interface DiscordTarget {
  guildId: string;
  channelId: string;
  threadId: string;
  starterMessageId: string;
}

export interface StartRunInput {
  agent: AgentKind;
  machine: string;
  cwd: string;
  prompt: string;
  target: DiscordTarget;
}

export type RuntimeEvent =
  | { type: "assistant.delta"; runId: string; delta: string; itemId?: string; turnId?: string; createdAt: string }
  | { type: "assistant.completed"; runId: string; text?: string; itemId?: string; turnId?: string; createdAt: string }
  | { type: "tool.started" | "tool.updated" | "tool.completed"; runId: string; title: string; detail?: string; itemType?: string; status?: string; createdAt: string }
  | { type: "approval.requested"; runId: string; title: string; detail?: string; requestId?: string; createdAt: string }
  | { type: "approval.resolved"; runId: string; title: string; detail?: string; createdAt: string }
  | { type: "plan.updated"; runId: string; title: string; steps: Array<{ step: string; status: string }>; createdAt: string }
  | { type: "task.progress"; runId: string; title: string; detail?: string; createdAt: string }
  | { type: "turn.started"; runId: string; turnId?: string; createdAt: string }
  | { type: "turn.completed"; runId: string; status: "completed" | "failed" | "cancelled" | "interrupted"; usage?: unknown; error?: string; createdAt: string }
  | { type: "runtime.warning" | "runtime.error"; runId: string; title: string; detail?: string; createdAt: string };

export interface AgentAdapter {
  start(prompt: string): Promise<{ providerThreadId?: string; turnId?: string }>;
  send(prompt: string): Promise<{ turnId?: string }>;
  stop(): Promise<void>;
}
