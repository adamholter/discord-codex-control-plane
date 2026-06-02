import fs from "node:fs/promises";
import path from "node:path";
import type { RunRecord } from "../types.js";

interface StoreShape {
  runs: RunRecord[];
}

export class JsonStore {
  private readonly filePath: string;
  private data: StoreShape = { runs: [] };
  private loaded = false;
  private writeQueue = Promise.resolve();

  constructor(private readonly dataDir: string) {
    this.filePath = path.join(dataDir, "state.json");
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      this.data = JSON.parse(raw) as StoreShape;
      if (!Array.isArray(this.data.runs)) this.data.runs = [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await this.persist();
    }
    this.loaded = true;
  }

  async createRun(run: RunRecord): Promise<void> {
    await this.load();
    this.data.runs.push(run);
    await this.persistQueued();
  }

  async updateRun(id: string, patch: Partial<RunRecord>): Promise<RunRecord> {
    await this.load();
    const index = this.data.runs.findIndex((run) => run.id === id);
    if (index < 0) throw new Error(`Unknown run ${id}`);
    const current = this.data.runs[index]!;
    const next = { ...current, ...patch };
    this.data.runs[index] = next;
    await this.persistQueued();
    return next;
  }

  async getRun(id: string): Promise<RunRecord | undefined> {
    await this.load();
    return this.data.runs.find((run) => run.id === id);
  }

  async findRunByThread(threadId: string): Promise<RunRecord | undefined> {
    await this.load();
    return [...this.data.runs]
      .filter((run) => run.threadId === threadId)
      .sort((left: RunRecord, right: RunRecord) => right.updatedAt.localeCompare(left.updatedAt))[0];
  }

  async listRuns(limit = 20): Promise<RunRecord[]> {
    await this.load();
    return [...this.data.runs]
      .sort((left: RunRecord, right: RunRecord) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, limit);
  }

  private async persistQueued(): Promise<void> {
    this.writeQueue = this.writeQueue.then(() => this.persist());
    await this.writeQueue;
  }

  private async persist(): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(this.data, null, 2)}\n`);
    await fs.rename(tmp, this.filePath);
  }
}
