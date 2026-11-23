export interface ProgressReader {
  read(project: string, bytes: number): Promise<{ updatedAt: string; text: string; [key: string]: unknown } | null>;
  recent(limit: number): Promise<unknown>;
}
