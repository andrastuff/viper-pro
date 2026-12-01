/**
 * Viper's structured question (engine viper_ask_user, PLAN-ASK-USER.md). The engine stores it in the asking assistant
 * message as a json block `viper_ask_user_v1`; the answer goes back as a user message with a text block (what the user
 * chose, readable in history and for the model) and an `ask_user_answer` json block that the engine validates.
 * The checks here mirror the engine's so the card never offers an answer the server would refuse.
 */
export const ASK_REQUEST_KIND = "viper_ask_user_v1";
export const ASK_ANSWER_KIND = "ask_user_answer";

export interface AskOption { readonly id: string; readonly label: string; readonly description?: string; readonly recommended?: boolean }
export interface AskRequest {
  readonly question: string;
  readonly header?: string;
  readonly options: readonly AskOption[];
  readonly multiSelect: boolean;
  readonly allowFreeText: boolean;
  readonly context?: string;
}
export interface AskAnswer { readonly selected: readonly string[]; readonly freeText: string }

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.trim() && value.length <= max ? value.trim() : undefined;

function option(value: unknown): AskOption | undefined {
  const item = value as Record<string, unknown> | null;
  const id = text(item?.id, 32), label = text(item?.label, 60);
  if (!id || !label) return undefined;
  const description = text(item?.description, 200);
  return { id, label, ...(description ? { description } : {}), ...(item?.recommended === true ? { recommended: true } : {}) };
}

function options(value: unknown): AskOption[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length < 2 || value.length > 6) return undefined;
  const parsed = value.map(option);
  if (parsed.some((item) => item === undefined)) return undefined;
  const valid = parsed as AskOption[];
  return new Set(valid.map((item) => item.id)).size === valid.length ? valid : undefined;
}

/** The request carried by a json block's data, or undefined when it is not a valid structured question. */
export function parseAskRequest(data: unknown): AskRequest | undefined {
  const record = data as Record<string, unknown> | null;
  if (!record || record.kind !== ASK_REQUEST_KIND) return undefined;
  const question = text(record.question, 300), parsed = options(record.options);
  if (!question || !parsed) return undefined;
  const allowFreeText = record.allowFreeText !== false;
  if (parsed.length === 0 && !allowFreeText) return undefined;
  const header = text(record.header, 24), context = text(record.context, 500);
  return { question, ...(header ? { header } : {}), options: parsed, multiSelect: record.multiSelect === true && parsed.length > 0,
    allowFreeText, ...(context ? { context } : {}) };
}

/** The structured question in a message's content blocks (wire `{ type: "json", data }`), if any. */
export function askRequestIn(content: readonly { readonly type: string; readonly data?: unknown }[]): AskRequest | undefined {
  for (const block of content) {
    if (block.type !== "json") continue;
    const request = parseAskRequest(block.data);
    if (request) return request;
  }
  return undefined;
}

/** Whether the card may send this answer (the same rules the engine applies). */
export function answerReady(request: AskRequest, answer: AskAnswer): boolean {
  const typed = answer.freeText.trim().length > 0;
  if (typed && (!request.allowFreeText || answer.freeText.length > 4000)) return false;
  if (!request.multiSelect && answer.selected.length > 1) return false;
  const ids = new Set(request.options.map((item) => item.id));
  if (answer.selected.some((id) => !ids.has(id))) return false;
  return answer.selected.length > 0 || typed;
}

/** Text shown in history (and read by the model) plus the json the engine validates. */
export function answerPayload(request: AskRequest, answer: AskAnswer): { readonly text: string; readonly data: Record<string, unknown> } {
  const labels = answer.selected.map((id) => request.options.find((item) => item.id === id)?.label ?? id);
  const typed = answer.freeText.trim();
  const text = [labels.join(", "), typed].filter(Boolean).join(labels.length > 0 && typed ? "\nCatatan: " : "");
  return { text, data: { kind: ASK_ANSWER_KIND, selected: [...answer.selected], ...(typed ? { freeText: typed } : {}) } };
}
