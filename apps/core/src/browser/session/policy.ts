export type ActionRisk = "auto" | "requires_approval" | "blocked";

export interface RiskEvaluation {
  readonly risk: ActionRisk;
  readonly reason?: string | undefined;
}

const CONSEQUENTIAL_KEYWORDS = [
  "submit", "save", "send", "delete", "remove", "pay", "buy", "purchase",
  "approve", "transfer", "confirm", "checkout", "order", "destroy",
  // Indonesian keywords
  "simpan", "kirim", "hapus", "bayar", "beli", "setujui", "konfirmasi", "pesan"
];

export function isConsequentialText(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  return CONSEQUENTIAL_KEYWORDS.some((kw) => lower.includes(kw));
}

function checkConsequential(actionType: string, targetName: string, targetRole: string): string | null {
  if (actionType === "click" && targetRole === "button" && isConsequentialText(targetName)) {
    return `Consequential button click: "${targetName}"`;
  }
  if (actionType === "login") return "Authentication / login requires confirmation";
  if (actionType === "upload" || actionType === "download") return `File transfer operation: ${actionType}`;
  if (actionType === "dialog" && targetName === "accept") return "Accepting browser alert/confirm dialog";
  return null;
}

export function evaluateActionRisk(actionType: string, targetName = "", targetRole = ""): RiskEvaluation {
  const reason = checkConsequential(actionType, targetName, targetRole);
  if (reason) return { risk: "requires_approval", reason };
  return { risk: "auto" };
}
