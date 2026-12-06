import type { ChatInputCommandInteraction, Client, Message, TextChannel, ThreadChannel } from "discord.js";
import { ChannelType, Events, GatewayIntentBits, Partials, SlashCommandBuilder } from "discord.js";
import { Client as DiscordClient } from "discord.js";
import type { AppConfig } from "../config.js";
import type { JsonStore } from "../store/jsonStore.js";
import type { AgentKind, RunRecord } from "../types.js";
import { codeBlock, nowIso, truncateDiscord } from "../utils/text.js";
import { ensureControlChannels, type ControlChannels } from "./channelSetup.js";
import { DiscordRenderer } from "./DiscordRenderer.js";
import { RunManager } from "../runtime/RunManager.js";

const RESERVED_COMMANDS = new Set(["/status", "/stop", "/runs", "/machines", "/logs"]);

export class DiscordBot {
  readonly client: Client;
  private channels: ControlChannels | null = null;
  private renderer: DiscordRenderer;
  private runs: RunManager;

  constructor(
    private readonly config: AppConfig,
    private readonly store: JsonStore,
  ) {
    this.client = new DiscordClient({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMessageReactions,
      ],
      partials: [Partials.Channel, Partials.Message],
    });
    this.renderer = new DiscordRenderer(this.client, store);
    this.runs = new RunManager(config, store);
    this.runs.on("runtimeEvent", (event) => {
      void this.renderer.render(event);
    });
  }

  async start(): Promise<void> {
    if (!this.config.DISCORD_TOKEN) throw new Error("DISCORD_TOKEN is missing.");
    this.client.once(Events.ClientReady, async () => {
      this.channels = await ensureControlChannels(this.client, this.config);
      await this.registerSlashCommands();
      await this.channels.machineStatus.send({
        content: `Agent control plane online at ${new Date().toLocaleString()}. Default agent: \`${this.config.DEFAULT_AGENT}\`.`,
      });
      console.log(`Discord control plane ready as ${this.client.user?.tag ?? "bot"}`);
    });
    this.client.on(Events.MessageCreate, (message) => {
      void this.onMessage(message).catch(async (error) => {
        console.error(error);
        if (message.channel.isSendable()) {
          await message.reply(`Control-plane error: ${truncateDiscord(error instanceof Error ? error.message : String(error), 1200)}`);
        }
      });
    });
    this.client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.isChatInputCommand()) {
        void this.handleSlashCommand(interaction).catch(async (error) => {
          console.error(error);
          const content = `Control-plane error: ${truncateDiscord(error instanceof Error ? error.message : String(error), 1200)}`;
          if (interaction.deferred || interaction.replied) {
            await interaction.followUp({ content, ephemeral: true }).catch(() => undefined);
          } else {
            await interaction.reply({ content, ephemeral: true }).catch(() => undefined);
          }
        });
      }
    });
    await this.client.login(this.config.DISCORD_TOKEN);
  }

  private async registerSlashCommands(): Promise<void> {
    if (!this.client.application) return;
    const commands = [
      new SlashCommandBuilder().setName("status").setDescription("Show recent agent runs."),
      new SlashCommandBuilder().setName("runs").setDescription("Show recent agent runs."),
      new SlashCommandBuilder().setName("machines").setDescription("Show configured agent machines."),
      new SlashCommandBuilder().setName("stop").setDescription("Stop the run mapped to the current Discord thread."),
      new SlashCommandBuilder().setName("logs").setDescription("Show internal work logs for the run mapped to this thread."),
    ].map((command) => command.toJSON());

    if (!this.config.DISCORD_GUILD_ID) {
      await this.client.application.commands.set(commands);
      return;
    }
    const guild = await this.client.guilds.fetch(this.config.DISCORD_GUILD_ID);
    await guild.commands.set(commands);
  }

  private async onMessage(message: Message): Promise<void> {
    if (message.author.bot || !message.guildId) return;
    if (!this.isAllowed(message.author.id, message.guildId)) return;
    const content = message.content.trim();
    if (!content && message.attachments.size === 0) return;

    const command = content.split(/\s+/, 1)[0]?.toLowerCase();
    if (command && RESERVED_COMMANDS.has(command)) {
      await this.handleReservedCommand(message, command);
      return;
    }

    if (message.channel.isThread()) {
      const run = await this.store.findRunByThread(message.channel.id);
      if (run) {
        await this.runs.continueRun(run, content);
        await message.react("✅").catch(() => undefined);
        return;
      }
    }

    if (!this.shouldStartRun(message)) return;

    const agent = this.agentFromMessage(message) ?? this.config.DEFAULT_AGENT;
    const thread = await this.ensureThreadForMessage(message);
    const run = await this.runs.startRun({
      agent,
      machine: this.config.DEFAULT_MACHINE,
      cwd: this.config.DEFAULT_CWD,
      prompt: this.stripBotMention(message, content),
      target: {
        guildId: message.guildId,
        channelId: message.channelId,
        threadId: thread.id,
        starterMessageId: message.id,
      },
    });
    await this.renderer.initializeRunMessages(run);
    await this.runs.beginRun(run.id, this.stripBotMention(message, content));
    await message.react("🧵").catch(() => undefined);
  }

  // Agents run with full access, so only listed users (in the configured guild, if set) may drive them.
  private isAllowed(userId: string, guildId: string): boolean {
    if (this.config.DISCORD_GUILD_ID && guildId !== this.config.DISCORD_GUILD_ID) return false;
    return this.config.DISCORD_ALLOWED_USER_IDS.has(userId);
  }

  private shouldStartRun(message: Message): boolean {
    if (!this.channels) return false;
    if (message.channelId === this.channels.agents.id) return true;
    if (message.mentions.has(this.client.user!)) return true;
    return false;
  }

  private agentFromMessage(message: Message): AgentKind | undefined {
    const lower = message.content.toLowerCase();
    if (lower.includes("@claude") || lower.includes(" claude ")) return "claude";
    if (lower.includes("@antigravity") || lower.includes("@gemini") || lower.includes(" agyd ")) return "antigravity";
    if (lower.includes("@codex") || message.mentions.has(this.client.user!)) return "codex";
    return undefined;
  }

  private stripBotMention(message: Message, content: string): string {
    const botId = this.client.user?.id;
    if (!botId) return content;
    return content.replaceAll(`<@${botId}>`, "").replaceAll(`<@!${botId}>`, "").trim();
  }

  private async ensureThreadForMessage(message: Message): Promise<ThreadChannel> {
    if (message.channel.isThread()) return message.channel;
    if (message.hasThread && message.thread) return message.thread;
    const title = message.content.trim().replace(/\s+/g, " ").slice(0, 90) || "Agent run";
    return message.startThread({
      name: title,
      autoArchiveDuration: 1440,
      reason: "Agent control-plane run thread",
    });
  }

  private async handleReservedCommand(message: Message, command: string): Promise<void> {
    if (command === "/status" || command === "/runs") {
      const runs = await this.store.listRuns(10);
      const lines = runs.map((run) => `\`${run.id}\` ${run.status} ${run.agent}/${run.machine} - ${run.title}`);
      await message.reply(lines.length > 0 ? lines.join("\n") : "No runs yet.");
      return;
    }
    if (command === "/machines") {
      await message.reply(`local: online\n${this.config.DEFAULT_MACHINE === "local" ? "" : `${this.config.DEFAULT_MACHINE}: configured`}`.trim());
      return;
    }
    if (command === "/logs") {
      const run = message.channel.isThread() ? await this.store.findRunByThread(message.channel.id) : undefined;
      await message.reply(this.formatRunLogs(run));
      return;
    }
    if (command === "/stop") {
      const run = message.channel.isThread() ? await this.store.findRunByThread(message.channel.id) : undefined;
      if (!run) {
        await message.reply("No run is mapped to this thread.");
        return;
      }
      await this.runs.stopRun(run.id);
      await message.reply(`Stopped \`${run.id}\`.`);
    }
  }

  private async handleSlashCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({ content: "This control plane only runs inside a Discord server.", ephemeral: true });
      return;
    }
    if (!this.isAllowed(interaction.user.id, interaction.guildId)) {
      await interaction.reply({ content: "Not authorized.", ephemeral: true });
      return;
    }

    const command = `/${interaction.commandName}`;
    if (command === "/status" || command === "/runs") {
      const runs = await this.store.listRuns(10);
      const lines = runs.map((run) => `\`${run.id}\` ${run.status} ${run.agent}/${run.machine} - ${run.title}`);
      await interaction.reply({ content: lines.length > 0 ? lines.join("\n") : "No runs yet.", ephemeral: true });
      return;
    }
    if (command === "/machines") {
      await interaction.reply({
        content: `local: online\n${this.config.DEFAULT_MACHINE === "local" ? "" : `${this.config.DEFAULT_MACHINE}: configured`}`.trim(),
        ephemeral: true,
      });
      return;
    }
    if (command === "/logs") {
      const channel = interaction.channel;
      const run = channel?.isThread() ? await this.store.findRunByThread(channel.id) : undefined;
      await interaction.reply({ content: this.formatRunLogs(run), ephemeral: true });
      return;
    }
    if (command === "/stop") {
      const channel = interaction.channel;
      const run = channel?.isThread() ? await this.store.findRunByThread(channel.id) : undefined;
      if (!run) {
        await interaction.reply({ content: "No run is mapped to this thread.", ephemeral: true });
        return;
      }
      await this.runs.stopRun(run.id);
      await interaction.reply({ content: `Stopped \`${run.id}\`.` });
    }
  }

  private formatRunLogs(run: RunRecord | undefined): string {
    if (!run) return "No run is mapped to this thread.";
    const lines = run.workLogLines ?? [];
    if (lines.length === 0) return `No internal logs recorded for \`${run.id}\`.`;
    return truncateDiscord(`Internal logs for \`${run.id}\`\n${codeBlock(lines.slice(-80).join("\n"), "text")}`, 1900);
  }
}
