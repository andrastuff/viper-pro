/** Invalidate pending OAuth work immediately and serialize credential mutations per actor. */
export class AntigravityCoordination {
  private readonly revisions = new Map<string, number>();
  private readonly queues = new Map<string, Promise<unknown>>();

  begin(actor: string) {
    const next = (this.revisions.get(actor) ?? 0) + 1;
    this.revisions.set(actor, next);
    return next;
  }

  current(actor: string, revision: number) { return this.revisions.get(actor) === revision; }

  async commit<T>(actor: string, revision: number, action: () => Promise<T>): Promise<T> {
    return this.run(actor, () => {
      if (!this.current(actor, revision)) throw new Error("Antigravity connection attempt superseded");
      return action();
    });
  }

  async run<T>(actor: string, action: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(actor);
    const operation = Promise.resolve(previous).catch(() => undefined).then(action);
    this.queues.set(actor, operation);
    try { return await operation; }
    finally { if (this.queues.get(actor) === operation) this.queues.delete(actor); }
  }
}
