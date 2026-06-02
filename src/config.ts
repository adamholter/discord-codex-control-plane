import "dotenv/config";
import path from "node:path";
import { z } from "zod";

const ConfigSchema = z.object({
  DISCORD_TOKEN: optionalNonEmptyString(),
  DISCORD_CLIENT_ID: optionalNonEmptyString(),
  DISCORD_GUILD_ID: optionalNonEmptyString(),
  DEFAULT_AGENT: z.enum(["codex", "claude", "antigravity"]).default("codex"),
  DEFAULT_MACHINE: z.string().min(1).default("local"),
  DEFAULT_CWD: z.string().min(1).default("."),
  CODEX_BIN: z.string().min(1).default("codex"),
  CODEX_MODEL: z.string().min(1).default("gpt-5.4"),
  CODEX_EFFORT: z.string().min(1).default("medium"),
  AGENTS_CHANNEL_NAME: z.string().min(1).default("agents"),
  RUNS_CHANNEL_NAME: z.string().min(1).default("runs"),
  MACHINE_STATUS_CHANNEL_NAME: z.string().min(1).default("machine-status"),
  DATA_DIR: z.string().min(1).default("./data"),
});

export type AppConfig = z.infer<typeof ConfigSchema>;

export function loadConfig(): AppConfig {
  const parsed = ConfigSchema.parse(process.env);
  return {
    ...parsed,
    DATA_DIR: path.resolve(parsed.DATA_DIR),
    DEFAULT_CWD: path.resolve(parsed.DEFAULT_CWD),
  };
}

function optionalNonEmptyString() {
  return z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }, z.string().min(1).optional());
}
