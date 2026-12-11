import type { RunProgress } from "@/lib/viper/run-progress";

/** Live phases can arrive before the next durable replay batch. Keep only one candidate for that step. */
export class ModelProgress {
  private step: string | undefined;
  private closed = false;
  private pending: RunProgress | undefined;

  begin(step: string | undefined): RunProgress["phase"] | null {
    this.step = step;
    this.closed = false;
    if (!this.pending || this.pending.stepId !== step) return null;
    const { phase } = this.pending;
    this.pending = undefined;
    return phase;
  }

  receive(progress: RunProgress): RunProgress["phase"] | undefined {
    if (this.step === progress.stepId) return this.closed ? undefined : progress.phase;
    if (!this.pending || progress.occurredAt >= this.pending.occurredAt) this.pending = progress;
    return undefined;
  }

  close(step = this.step): void {
    if (step === this.step) this.closed = true;
    if (this.pending?.stepId === step) this.pending = undefined;
  }

  discardPending(): void { this.pending = undefined; }

  reset(): void {
    this.step = undefined;
    this.closed = false;
    this.pending = undefined;
  }
}
