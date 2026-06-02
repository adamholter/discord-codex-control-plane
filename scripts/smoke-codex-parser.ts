import { mapCodexNotification, mapCodexRequest } from "../src/codex/eventMapper.js";

const events = [
  ...mapCodexNotification("run1", "item/agentMessage/delta", {
    delta: "hello",
    turnId: "turn1",
    itemId: "item1",
  }),
  ...mapCodexNotification("run1", "item/started", {
    item: {
      id: "tool1",
      type: "command_execution",
      title: "Shell command",
      detail: "npm test",
      status: "in_progress",
    },
  }),
  ...mapCodexRequest("run1", "item/commandExecution/requestApproval", 42, {
    detail: "rm something",
  }),
  ...mapCodexNotification("run1", "turn/completed", {
    turn: { id: "turn1", status: "completed", usage: { input_tokens: 1 } },
  }),
];

if (events.length !== 4) {
  throw new Error(`Expected 4 mapped events, got ${events.length}`);
}
if (events[0]?.type !== "assistant.delta") {
  throw new Error("assistant delta mapping failed");
}
if (events[1]?.type !== "tool.started") {
  throw new Error("tool mapping failed");
}
if (events[2]?.type !== "approval.requested") {
  throw new Error("approval mapping failed");
}
if (events[3]?.type !== "turn.completed") {
  throw new Error("turn completion mapping failed");
}
console.log("codex parser smoke passed");
