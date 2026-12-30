export interface PreviewBinary {
  buffer: Buffer;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export interface PreviewRecord {
  id: string;
  userId: string;
  projectId: string;
  createdAt: number;
  expiresAt: number;
  optimized: PreviewBinary;
  thumbnail: PreviewBinary | null;
}

export interface CreatePreviewInput {
  userId: string;
  projectId: string;
  optimized: PreviewBinary;
  thumbnail: PreviewBinary | null;
}

export interface PreviewStoreOptions {
  ttlMs?: number;
  maxEntries?: number;
  maxTotalBytes?: number;
}

/**
 * Almacén efímero en memoria para resultados del laboratorio de optimización.
 * Nunca persiste en disco ni en R2; expira por TTL y tiene cupo acotado.
 */
export class PreviewStore {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly entries = new Map<string, PreviewRecord>();
  private totalBytes = 0;

  constructor(options: PreviewStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? 10 * 60 * 1000;
    this.maxEntries = options.maxEntries ?? 20;
    this.maxTotalBytes = options.maxTotalBytes ?? 128 * 1024 * 1024;
  }

  private recordBytes(record: PreviewRecord): number {
    return (
      record.optimized.buffer.length + (record.thumbnail?.buffer.length ?? 0)
    );
  }

  private deleteRecord(id: string): void {
    const record = this.entries.get(id);
    if (!record) {
      return;
    }
    this.totalBytes -= this.recordBytes(record);
    this.entries.delete(id);
  }

  cleanup(now = Date.now()): void {
    for (const [id, record] of this.entries) {
      if (record.expiresAt <= now) {
        this.deleteRecord(id);
      }
    }
  }

  create(input: CreatePreviewInput): PreviewRecord | null {
    const now = Date.now();
    this.cleanup(now);

    const record: PreviewRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      projectId: input.projectId,
      createdAt: now,
      expiresAt: now + this.ttlMs,
      optimized: input.optimized,
      thumbnail: input.thumbnail,
    };

    const bytes = this.recordBytes(record);
    if (bytes > this.maxTotalBytes) {
      return null;
    }

    while (
      (this.entries.size >= this.maxEntries ||
        this.totalBytes + bytes > this.maxTotalBytes) &&
      this.entries.size > 0
    ) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (!oldestKey) {
        break;
      }
      this.deleteRecord(oldestKey);
    }

    this.entries.set(record.id, record);
    this.totalBytes += bytes;
    return record;
  }

  getForActor(
    id: string,
    userId: string,
    projectId: string,
    now = Date.now(),
  ): PreviewRecord | null {
    this.cleanup(now);
    const record = this.entries.get(id);
    if (
      !record ||
      record.userId !== userId ||
      record.projectId !== projectId
    ) {
      return null;
    }
    return record;
  }

  removeForActor(id: string, userId: string, projectId: string): boolean {
    this.cleanup();
    const record = this.entries.get(id);
    if (
      !record ||
      record.userId !== userId ||
      record.projectId !== projectId
    ) {
      return false;
    }
    this.deleteRecord(id);
    return true;
  }

  stats(): { entries: number; totalBytes: number } {
    return { entries: this.entries.size, totalBytes: this.totalBytes };
  }
}
