import { extractUserAttachments } from "./attachment-display";
import { splitHandoffMessage } from "./context-handoff";

/**
 * A user message as stored may carry a handoff brief ([KONTEKS LANJUTAN] … ) and attachment notes beside what the
 * user typed. Editing and copying work on the typed part only; sending an edit puts the brief and notes back.
 */
export function visibleUserText(raw: string): string {
  return extractUserAttachments(splitHandoffMessage(raw).body).cleanText;
}

/** The edited text with the original handoff brief and attachment notes kept around it. */
export function rebuildEditedText(raw: string, edited: string): string {
  const { handoff, body } = splitHandoffMessage(raw);
  const typed = extractUserAttachments(body).cleanText;
  // What the bubble hid (attachment notes): the body without the typed text. When the typed text is not a plain
  // substring (notes were between its lines), the notes are recovered by removing each typed line instead.
  const notes = (typed && body.includes(typed) ? body.replace(typed, "") : typed.split("\n").reduce((rest, line) => (line.trim() ? rest.replace(line, "") : rest), body))
    .replace(/\n{3,}/g, "\n\n").trim();
  const next = [edited.trim(), notes].filter(Boolean).join("\n\n");
  return handoff ? `[KONTEKS LANJUTAN]\n${handoff}\n[/KONTEKS LANJUTAN]\n\n${next}` : next;
}
