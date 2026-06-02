import type { RuntimeEvent } from "../types.js";

function obj(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function readRoute(params: unknown): { turnId?: string; itemId?: string } {
  const p = obj(params);
  const turn = obj(p?.turn);
  const item = obj(p?.item);
  const turnId = str(p?.turnId) ?? str(turn?.id);
  const itemId = str(p?.itemId) ?? str(item?.id);
  return {
    ...(turnId ? { turnId } : {}),
    ...(itemId ? { itemId } : {}),
  };
}

function normalizeItemType(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  return raw;
}

function itemTitle(itemType: string | undefined, payload: Record<string, unknown> | undefined): string {
  const title = str(payload?.title);
  if (title) return title;
  switch (itemType) {
    case "command_execution":
      return "Shell command";
    case "file_change":
      return "File change";
    case "mcp_tool_call":
      return "MCP tool";
    case "dynamic_tool_call":
      return "Tool call";
    case "web_search":
      return "Web search";
    case "image_view":
      return "Image view";
    case "assistant_message":
      return "Assistant message";
    default:
      return "Tool";
  }
}

function detailFromPayload(payload: Record<string, unknown> | undefined): string | undefined {
  const direct = str(payload?.detail) ?? str(payload?.summary) ?? str(payload?.message);
  if (direct) return direct;
  const command = str(obj(payload?.data)?.command) ?? str(obj(payload?.params)?.command);
  if (command) return command;
  return undefined;
}

export function mapCodexNotification(runId: string, method: string, params: unknown): RuntimeEvent[] {
  const createdAt = new Date().toISOString();
  const route = readRoute(params);
  const p = obj(params);

  if (method === "item/agentMessage/delta") {
    const delta = str(p?.delta);
    return delta ? [{ type: "assistant.delta", runId, delta, ...route, createdAt }] : [];
  }

  if (method === "turn/started") {
    return [{ type: "turn.started", runId, ...(route.turnId ? { turnId: route.turnId } : {}), createdAt }];
  }

  if (method === "turn/completed") {
    const turn = obj(p?.turn);
    const statusRaw = str(turn?.status);
    const status =
      statusRaw === "failed"
        ? "failed"
        : statusRaw === "cancelled"
          ? "cancelled"
          : statusRaw === "interrupted"
            ? "interrupted"
            : "completed";
    const error = str(obj(turn?.error)?.message);
    return [
      {
        type: "turn.completed",
        runId,
        status,
        ...(error ? { error } : {}),
        ...(turn?.usage !== undefined ? { usage: turn.usage } : {}),
        createdAt,
      },
    ];
  }

  if (method === "turn/plan/update" || method === "turn/plan/updated") {
    const plan = Array.isArray(p?.plan) ? p.plan : [];
    return [
      {
        type: "plan.updated",
        runId,
        title: "Plan updated",
        steps: plan
          .map((step) => obj(step))
          .filter((step): step is Record<string, unknown> => Boolean(step))
          .map((step) => ({
            step: str(step.step) ?? str(step.text) ?? "Step",
            status: str(step.status) ?? "pending",
          })),
        createdAt,
      },
    ];
  }

  const item = obj(p?.item) ?? p;
  const itemType = normalizeItemType(str(item?.type) ?? str(item?.itemType));
  const isTool =
    itemType === "command_execution" ||
    itemType === "file_change" ||
    itemType === "mcp_tool_call" ||
    itemType === "dynamic_tool_call" ||
    itemType === "collab_agent_tool_call" ||
    itemType === "web_search" ||
    itemType === "image_view";

  if (isTool && (method === "item/started" || method === "item/updated" || method === "item/completed")) {
    const type =
      method === "item/started" ? "tool.started" : method === "item/completed" ? "tool.completed" : "tool.updated";
    const detail = detailFromPayload(item);
    const status = str(item?.status);
    return [
      {
        type,
        runId,
        title: itemTitle(itemType, item),
        ...(detail ? { detail } : {}),
        itemType,
        ...(status ? { status } : {}),
        createdAt,
      },
    ];
  }

  if (method === "error") {
    const detail = str(obj(p?.error)?.message) ?? str(p?.message);
    return [
      {
        type: "runtime.error",
        runId,
        title: "Codex error",
        ...(detail ? { detail } : {}),
        createdAt,
      },
    ];
  }

  return [];
}

export function mapCodexRequest(runId: string, method: string, id: string | number, params: unknown): RuntimeEvent[] {
  const createdAt = new Date().toISOString();
  const p = obj(params);
  if (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileRead/requestApproval" ||
    method === "item/fileChange/requestApproval"
  ) {
    const detail = detailFromPayload(p);
    return [
      {
        type: "approval.requested",
        runId,
        title:
          method === "item/commandExecution/requestApproval"
            ? "Command approval requested"
            : method === "item/fileRead/requestApproval"
              ? "File-read approval requested"
              : "File-change approval requested",
        ...(detail ? { detail } : {}),
        requestId: String(id),
        createdAt,
      },
    ];
  }
  if (method === "item/tool/requestUserInput") {
    return [
      {
        type: "approval.requested",
        runId,
        title: "User input requested",
        detail: JSON.stringify(p?.questions ?? p ?? {}, null, 2),
        requestId: String(id),
        createdAt,
      },
    ];
  }
  return [];
}
