export const DISCORD_MESSAGE_LIMIT = 2000;
export const DISCORD_SAFE_LIMIT = 1850;

export function truncateDiscord(text: string, limit = DISCORD_SAFE_LIMIT): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 32)).trimEnd()}\n\n...[truncated]`;
}

export function codeBlock(text: string, lang = ""): string {
  const safe = text.replaceAll("```", "'''");
  return `\`\`\`${lang}\n${truncateDiscord(safe, 1700)}\n\`\`\``;
}

export function titleFromPrompt(prompt: string): string {
  const first = prompt.trim().replace(/\s+/g, " ").slice(0, 72);
  return first.length > 0 ? first : "Agent run";
}

export function nowIso(): string {
  return new Date().toISOString();
}

