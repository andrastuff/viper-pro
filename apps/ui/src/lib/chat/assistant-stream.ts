import type { MessageDelta } from "@/lib/viper/client";
import type { RunProgress } from "@/lib/viper/run-progress";
import type { DurableEvent, PublicMessage } from "@/lib/viper/types";
import { assistantReplyFlags, textOf, toolActivity, withToolResult, withToolStatus } from "./http-mapping";
import { LiveText } from "./live-text";
import { ModelProgress } from "./model-progress";
import { ChatStore } from "./store";
import { hasContent, hasTool, patchTool, withActivity, withActivityEnd, withNote, withTools } from "./timeline";
import { Typewriter } from "./typewriter";
import type { ChatMessage, ChatState } from "./types";
import { maskSecrets } from "./mask-secrets";
import { askRequestIn } from "@/lib/ask-user/request";

type Update = (message: ChatMessage) => ChatMessage;

/**
 * The live assistant answer of a run: one bubble with a run clock, an ordered timeline (narration and tools
 * with arguments, results and durations) and the answer text (live deltas, else the typewriter).
 */
export abstract class AssistantStream extends ChatStore {
  protected assistantId: string | null = null;
  protected readonly live = new LiveText();
  protected readonly modelProgress = new ModelProgress();
  protected readonly typewriter: Typewriter;

  protected constructor(protected readonly newId: () => string, streamDelayMs: number) {
    super();
    this.typewriter = new Typewriter(streamDelayMs, {
      textOf: (id) => this.getState().messages.find((m) => m.id === id)?.text,
      setText: (id, text) => this.updateMessage(id, (m) => ({ ...m, text })),
      endStreaming: (id) => this.updateMessage(id, (m) => ({ ...m, streaming: false })),
    });
  }

  protected override set(patch: Partial<ChatState>): void {
    if (patch.status === "waiting_for_input" || patch.status === "waiting_for_approval") this.clearModelProgress(true);
    if (patch.connection === "reconnecting") this.clearModelProgress(false);
    if (patch.status === "waiting_for_input") this.endAssistant();
    super.set(patch);
  }

  protected beginAssistant(): void {
    this.typewriter.flush();
    this.live.resetDrafts();
    const id = `live-${this.newId()}`;
    this.assistantId = id;
    this.appendMessage({ id, role: "assistant", text: "", streaming: true, tools: [], timeline: [], createdAt: Date.now(),
      activity: { startedAt: Date.now(), steps: 0, thinking: true } });
  }

  protected updateAssistant(update: Update): void {
    if (this.assistantId === null) this.beginAssistant();
    this.updateMessage(this.assistantId!, update);
  }

  /** A tool may belong to an earlier bubble of the same run (the user steered meanwhile). */
  protected updateTool(toolId: string, update: Update): void {
    const owner = this.getState().messages.findLast((m) => m.role === "assistant" && hasTool(m, toolId));
    if (owner) this.updateMessage(owner.id, update);
    else this.updateAssistant(update);
  }

  /** Activity events shared by every run: clock, steps, tools. Returns false for other event types. */
  protected applyActivity(event: DurableEvent): boolean {
    const handler = this.activityHandlers[event.type];
    handler?.(event, event.occurredAt ?? Date.now(), event.toolCallId ?? "");
    return handler !== undefined;
  }

  private readonly activityHandlers: Readonly<Record<string, (event: DurableEvent, at: number, id: string) => void>> = {
    "run.queued": (_e, at) => this.updateAssistant((m) => withActivity(m, { startedAt: at }, at)),
    "run.started": (_e, at) => this.updateAssistant((m) => withActivity(m, { startedAt: at }, at)),
    "step.started": (e, at) => {
      const modelPhase = this.modelProgress.begin(e.stepId);
      this.updateAssistant((m) => withActivity(m, { steps: Number(e.payload.index ?? 0), thinking: true, modelPhase }, at));
    },
    "tool.started": (e, at, id) => {
      this.modelProgress.close(e.stepId);
      this.toolStarted(id, String((e.payload.tool as { name?: string } | undefined)?.name ?? "tool"), at);
    },
    "tool.completed": (_e, at, id) => this.updateTool(id, (m) => patchTool(withToolStatus(m, id, "succeeded"), id, { endedAt: at })),
    "tool.failed": (e, at, id) => this.updateTool(id, (m) =>
      patchTool(withToolStatus(m, id, e.payload.outcome === "unknown" ? "unknown" : "failed"), id, { endedAt: at })),
    "message.completed": (e, at) => this.assistantMessage(e.payload.message as PublicMessage, at, e.stepId),
  };

  protected applyDelta(delta: MessageDelta): void {
    if (!delta.delta || !this.live.accepts(delta)) return;
    if (!this.live.active) this.typewriter.flush();
    this.updateAssistant((m) => ({ ...withActivity(m, { thinking: false, modelPhase: null }), streaming: true, text: this.live.add(delta, m.text) }));
  }

  protected applyProgress(progress: RunProgress): void {
    const modelPhase = this.modelProgress.receive(progress);
    if (modelPhase === undefined || this.assistantId === null) return;
    const assistant = this.getState().messages.find(message => message.id === this.assistantId);
    if (assistant?.activity?.modelPhase === modelPhase) return;
    this.updateMessage(this.assistantId, message => withActivity(message, { modelPhase, thinking: true }));
  }

  private clearModelProgress(close: boolean): void {
    if (close) this.modelProgress.close();
    this.modelProgress.discardPending();
    const assistant = this.getState().messages.find(message => message.id === this.assistantId);
    if (assistant?.activity?.modelPhase) this.updateMessage(assistant.id, message => withActivity(message, { modelPhase: null }));
  }

  /** Stops the bubble (run over or handed to a new bubble); keeps text still being revealed. */
  protected endAssistant(at = Date.now()): void {
    const id = this.assistantId;
    if (id === null) return;
    this.updateMessage(id, (m) => withActivityEnd(m, at));
    if (!this.typewriter.endStreamingWhenDone(id)) this.updateMessage(id, (m) => ({ ...m, streaming: false }));
    this.assistantId = null;
  }

  /**
   * The run read a user message mid-run (steering, from this tab or another): the answer so far ends, the message
   * takes its place in the thread and the run continues in a new bubble on the same run clock.
   */
  private userTurn(id: string, text: string): void {
    const state = this.getState();
    if (state.messages.some((m) => m.id === id)) return; // already shown (history)
    this.typewriter.flush();
    const current = state.messages.find((m) => m.id === this.assistantId);
    const clock = current?.activity;
    if (current && !hasContent(current)) this.set({ messages: state.messages.filter((m) => m.id !== current.id) });
    else this.endAssistant();
    this.assistantId = null;
    this.appendMessage({ id, role: "user", text, streaming: false, tools: [], createdAt: Date.now() });
    this.set({ steering: (this.getState().steering ?? []).filter((item) => item.id !== id) });
    this.beginAssistant();
    if (clock) this.updateAssistant((m) => withActivity(m, { startedAt: clock.startedAt, steps: clock.steps }));
  }

  private toolStarted(id: string, name: string, at: number): void {
    const known = this.getState().messages.some((m) => m.role === "assistant" && hasTool(m, id));
    if (!known) this.updateAssistant((m) => withTools(m, [toolActivity(id, name)]));
    this.updateTool(id, (m) => withActivity(patchTool(m, id, { startedAt: at, status: "running" }), { thinking: false, modelPhase: null }, at));
  }

  private assistantMessage(message: PublicMessage, at: number, stepId?: string): void {
    if (message.role === "user") return this.userTurn(message.id, textOf(message.content));
    if (message.role === "tool") {
      this.updateTool(message.toolCallId, (m) => patchTool(withToolResult(m, message), message.toolCallId, { endedAt: at }));
      return;
    }
    if (message.role !== "assistant") return;
    this.modelProgress.close(stepId);
    const text = textOf(message.content);
    const calls = message.toolCalls ?? [];
    const askRequest = askRequestIn(message.content);
    if (askRequest) return this.appendQuestion(message.id, text, askRequest, at, stepId);
    if (calls.length > 0) {
      const before = this.live.complete(stepId, "");
      const tools = calls.map((call) => ({ ...toolActivity(call.id, call.name), arguments: maskSecrets(call.arguments) }));
      this.updateAssistant((m) => withTools(withNote({ ...withActivity(m, { thinking: false, modelPhase: null }), text: before?.text ?? m.text },
        message.id, text || before?.draft || ""), tools));
      return;
    }
    this.completeAnswer(message, text, stepId);
  }

  private completeAnswer(message: PublicMessage, text: string, stepId?: string): void {
    this.updateAssistant((m) => withActivity({ ...m, ...assistantReplyFlags(message, text) }, { thinking: false, modelPhase: null }));
    const live = this.live.complete(stepId, text);
    if (live) this.updateAssistant((m) => withNote({ ...m, text: live.text }, `draft-${message.id}`,
      text.startsWith(live.draft.trim()) ? "" : live.draft));
    else if (text !== "") this.typewriter.append(this.assistantId!, text);
  }

  private appendQuestion(id: string, text: string, askRequest: NonNullable<ChatMessage["askRequest"]>, at: number, stepId?: string): void {
    if (this.getState().messages.some((message) => message.id === id)) return;
    this.typewriter.flush();
    const live = this.live.complete(stepId, "");
    if (live && this.assistantId) {
      const prelude = text.startsWith(live.draft.trim()) ? "" : live.draft.trim();
      this.updateAssistant((m) => ({ ...m, text: [live.text, prelude].filter(Boolean).join("\n\n"),
        ...(prelude ? { askPreludeFor: id } : {}) }));
    }
    const turn = this.assistantId;
    this.endAssistant(at);
    this.live.resetDrafts();
    this.set({ messages: this.getState().messages.filter((message) => message.id !== turn || hasContent(message)) });
    this.appendMessage({ id, role: "assistant", text, askRequest, streaming: false, tools: [], createdAt: at });
  }
}
