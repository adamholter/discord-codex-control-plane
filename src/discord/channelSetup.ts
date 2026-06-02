import type { Client, Guild, TextChannel } from "discord.js";
import { ChannelType, PermissionsBitField } from "discord.js";
import type { AppConfig } from "../config.js";

export interface ControlChannels {
  agents: TextChannel;
  runs: TextChannel;
  machineStatus: TextChannel;
}

export async function ensureControlChannels(client: Client, config: AppConfig): Promise<ControlChannels> {
  if (!config.DISCORD_GUILD_ID) throw new Error("DISCORD_GUILD_ID is required.");
  const guild = await client.guilds.fetch(config.DISCORD_GUILD_ID);
  const channels = {
    agents: await ensureTextChannel(guild, config.AGENTS_CHANNEL_NAME),
    runs: await ensureTextChannel(guild, config.RUNS_CHANNEL_NAME),
    machineStatus: await ensureTextChannel(guild, config.MACHINE_STATUS_CHANNEL_NAME),
  };
  await ensurePinnedGuides(channels);
  return channels;
}

async function ensureTextChannel(guild: Guild, name: string): Promise<TextChannel> {
  const channels = await guild.channels.fetch();
  const existing = channels.find(
    (channel) => channel?.type === ChannelType.GuildText && channel.name === name,
  );
  if (existing?.type === ChannelType.GuildText) return existing;
  return guild.channels.create({
    name,
    type: ChannelType.GuildText,
    reason: "Discord Codex Control Plane setup",
    permissionOverwrites: [
      {
        id: guild.roles.everyone.id,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
          PermissionsBitField.Flags.CreatePublicThreads,
          PermissionsBitField.Flags.SendMessagesInThreads,
        ],
      },
    ],
  });
}

async function ensurePinnedGuides(channels: ControlChannels): Promise<void> {
  await ensurePinnedGuide(
    channels.agents,
    "agents",
    [
      "**Discord Codex Control Plane**",
      "",
      "Use this channel as the main inbox for Codex work.",
      "",
      "- Send a normal message here to start a Codex task. No `/run` command is needed.",
      "- The bot creates a Discord thread for each task. Reply in that thread to continue the same Codex session.",
      "- This repo only wires up Codex. The config keeps agent names extensible, but alternate adapters are not included here.",
      "- Slash commands are only for controls: `/status`, `/runs`, `/machines`, `/stop`, `/logs`.",
      "- Normal runs only show Codex's final message. Use `/logs` inside a run thread when you want the internal tool/work log.",
      "",
      "Quick start: type `Update the README in ./example-project and run tests`.",
    ].join("\n"),
  );

  await ensurePinnedGuide(
    channels.runs,
    "runs",
    [
      "**Run history**",
      "",
      "This channel is for run summaries and operational visibility.",
      "",
      "- Use `/runs` or `/status` to see recent work.",
      "- Open a run thread to see the streamed assistant message and structured work log.",
      "- Reply inside a run thread to continue that same underlying Codex thread.",
      "- Use `/stop` inside a run thread if a task should be halted.",
      "- Use `/logs` inside a run thread to inspect internal tool calls and progress.",
    ].join("\n"),
  );

  await ensurePinnedGuide(
    channels.machineStatus,
    "machine-status",
    [
      "**Machine status**",
      "",
      "This channel is for the control-plane daemon and machine availability.",
      "",
      "- `local` means the current machine is available to run Codex jobs.",
      "- Future laptop/Mac Mini workers should report their online/offline state here.",
      "- Use `/machines` for the current configured worker list.",
      "- Startup messages here mean the Discord bot connected successfully and refreshed channel setup.",
    ].join("\n"),
  );
}

async function ensurePinnedGuide(channel: TextChannel, key: string, body: string): Promise<void> {
  const marker = `<!-- adam-agents-guide:${key} -->`;
  const content = `${body}\n\n${marker}`;
  const pinned = await channel.messages.fetchPins();
  const existing = pinned.items
    .map((item) => item.message)
    .find((message) => message.author.id === channel.client.user?.id && message.content.includes(marker));
  if (existing) {
    if (existing.content !== content) await existing.edit(content);
    return;
  }
  const message = await channel.send(content);
  await message.pin("Discord Codex Control Plane guide").catch(() => undefined);
}
