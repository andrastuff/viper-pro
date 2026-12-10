import type { MessageDelta } from "@/lib/viper/client";

/** Durable messages and provisional deltas can arrive out of order across model steps. */
export class LiveText {
  private readonly drafts = new Map<string, string>();
  private readonly closed = new Set<string>();
  private base = "";

  accepts(delta: MessageDelta): boolean {
    return !this.closed.has(delta.stepId ?? delta.modelCallId);
  }

  add(delta: MessageDelta, current: string): string {
    const key = delta.stepId ?? delta.modelCallId;
    if (!this.active) this.base = current;
    this.drafts.set(key, (this.drafts.get(key) ?? "") + delta.delta);
    return this.display();
  }

  complete(stepId: string | undefined, final: string): { text: string; draft: string } | null {
    const key = stepId ?? this.drafts.keys().next().value;
    const draft = this.drafts.get(key ?? "") ?? "";
    if (key) { this.closed.add(key); this.drafts.delete(key); }
    if (!draft && !this.active) return null;
    this.base = join(this.base, final);
    return { text: this.display(), draft };
  }

  get active(): boolean { return this.drafts.size > 0; }
  resetDrafts(): void { this.drafts.clear(); this.base = ""; }
  reset(): void { this.resetDrafts(); this.closed.clear(); }

  private display(): string { return [...this.drafts.values()].reduce(join, this.base); }
}

const join = (base: string, text: string) => (base === "" ? text : text === "" ? base : `${base}\n\n${text}`);
