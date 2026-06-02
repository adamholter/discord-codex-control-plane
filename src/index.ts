import { loadConfig } from "./config.js";
import { DiscordBot } from "./discord/DiscordBot.js";
import { JsonStore } from "./store/jsonStore.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const store = new JsonStore(config.DATA_DIR);
  await store.load();
  const bot = new DiscordBot(config, store);
  await bot.start();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

