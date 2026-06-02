import { loadConfig } from "../src/config.js";
import { CodexAdapter } from "../src/codex/CodexAdapter.js";

const config = loadConfig();
const adapter = new CodexAdapter(config, "smoke-live", config.DEFAULT_CWD);
let assistantText = "";
const events: string[] = [];

adapter.on("runtimeEvent", (event) => {
  events.push(event.type);
  if (event.type === "assistant.delta") assistantText += event.delta;
  console.log(event.type, "title" in event ? event.title : "");
});

const timeout = setTimeout(async () => {
  await adapter.stop();
  throw new Error("live smoke timed out");
}, 120_000);

try {
  const started = await adapter.start("Reply with exactly: discord codex smoke ok");
  console.log("started", started);
  const deadline = Date.now() + 90_000;
  while (!events.includes("turn.completed") && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!events.includes("turn.completed")) throw new Error("turn did not complete");
  if (!assistantText.toLowerCase().includes("discord codex smoke ok")) {
    throw new Error(`unexpected assistant text: ${assistantText}`);
  }
  console.log("live codex smoke passed");
} finally {
  clearTimeout(timeout);
  await adapter.stop();
}
