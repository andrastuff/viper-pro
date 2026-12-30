import { clean, planFrom, type LivePlan, type LiveRunEvent } from "./live-events.js";

type ToolState = "running" | "ok" | "failed";
const KEPT_TOOLS = 50;
const SHOWN_TOOLS = 4;
const SHOWN_DONE = 3;
const SHOWN_NEXT = 6;
const MAX_BODY = 3_200;
const ICON: Record<ToolState, string> = { running: "⏳", ok: "✅", failed: "❌" };

/** What the transient Telegram status shows: the latest plan checklist and the most recent tool steps. */
export class ActivityFeed {
  private readonly tools = new Map<string, { readonly name: string; state: ToolState }>();
  private seen = 0;
  private total = 0;
  private steps = 0;
  private failed = 0;
  private plan: LivePlan | undefined;

  /** Returns true when the visible status changed. Events at or below the last applied sequence are replays. */
  apply(event: LiveRunEvent): boolean {
    if (event.sequence <= this.seen) return false;
    this.seen = event.sequence;
    if (event.type === "step.started") return this.stepped(event.index);
    if (event.type === "tool.started") return this.started(event.toolCallId, event.name);
    if (event.type === "tool.finished") return this.finished(event.toolCallId, event.ok);
    const plan = planFrom(event.toolCalls);
    if (!plan) return false;
    this.plan = plan;
    return true;
  }

  get empty() { return this.total === 0 && this.steps === 0 && !this.plan; }
  get hasPlan() { return this.plan !== undefined; }

  render(): string {
    const sections = [this.plan ? planLines(this.plan) : [], [...this.stepLines(), ...this.toolLines()]].filter(lines => lines.length);
    const body = sections.map(lines => lines.join("\n")).join("\n\n");
    return body.length > MAX_BODY ? `${body.slice(0, MAX_BODY - 1).replace(/[\uD800-\uDBFF]$/u, "")}…` : body;
  }

  /** Model steps only grow: a replayed older step never lowers the count. */
  private stepped(index: number) {
    if (index <= this.steps) return false;
    this.steps = index;
    return true;
  }

  private started(id: string, name: string) {
    const prior = this.tools.get(id);
    if (prior) { prior.state = "running"; return true; }
    this.total += 1;
    this.tools.set(id, { name: clean(name, 48) || "tool", state: "running" });
    if (this.tools.size > KEPT_TOOLS) this.tools.delete(this.tools.keys().next().value!);
    return true;
  }

  private finished(id: string, ok: boolean) {
    const tool = this.tools.get(id);
    if (!tool || tool.state !== "running") return false;
    tool.state = ok ? "ok" : "failed";
    if (!ok) this.failed += 1;
    return true;
  }

  /** One model call is one step; one step can dispatch several tools at once. */
  private stepLines(): string[] {
    return this.steps ? [`🧠 ${this.steps} langkah model`] : [];
  }

  private toolLines(): string[] {
    if (!this.total) return [];
    const summary = `🔧 ${this.total} tool${this.failed ? ` · ${this.failed} gagal` : ""}`;
    const recent = [...this.tools.values()].slice(-SHOWN_TOOLS).map(tool => `${ICON[tool.state]} ${tool.name}`);
    return [summary, ...recent];
  }
}

function planLines(plan: LivePlan): string[] {
  const lines = plan.goal ? [`🎯 ${plan.goal}`] : [];
  const hidden = plan.completed.length - SHOWN_DONE;
  if (hidden > 0) lines.push(`✅ … ${hidden} langkah selesai sebelumnya`);
  lines.push(...plan.completed.slice(-SHOWN_DONE).map(step => `✅ ${step}`));
  const active = plan.status === "working" || plan.status === "planned";
  lines.push(...plan.next.slice(0, SHOWN_NEXT).map((step, index) => `${index === 0 && active ? "🔄" : "⬜"} ${step}`));
  if (plan.next.length > SHOWN_NEXT) lines.push(`⬜ … +${plan.next.length - SHOWN_NEXT} lagi`);
  lines.push(...plan.blockers.slice(0, 3).map(blocker => `⚠️ ${blocker}`));
  const summary = planSummary(plan);
  if (summary) lines.push(summary);
  return lines;
}

function planSummary(plan: LivePlan): string | undefined {
  const total = plan.completed.length + plan.next.length;
  if (total === 0) return plan.status === "done" ? "📋 Rencana selesai" : undefined;
  if (plan.status === "done" || plan.next.length === 0) return `📋 Rencana selesai · ${total}/${total}`;
  const step = Math.min(plan.completed.length + 1, total);
  return `📋 Langkah ${step}/${total}${plan.status === "blocked" ? " · terhambat" : ""}`;
}
