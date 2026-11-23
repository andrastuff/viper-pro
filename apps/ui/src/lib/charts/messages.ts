import type { ChatMessage } from "@/lib/chat/types";
import type { PublicMessage } from "@/lib/viper/types";
import { parseChart, record } from "./parse";
import type { ChartSpec } from "./types";

/** Charts come from paired successful tool evidence, never executable model HTML or invented URLs. */
export function withChartResults(message: ChatMessage, result: Extract<PublicMessage, { role: "tool" }>) {
  if (result.outcome !== "success" || !message.tools.some(tool => tool.id === result.toolCallId)) return message;
  const found: ChartSpec[] = []; let visited = 0;
  const visit = (value: unknown, depth: number) => {
    if (depth > 6 || ++visited > 80) return;
    const chart = parseChart(value); if (chart) { found.push(chart); return; }
    const object = record(value); if (!object) return;
    for (const key of ["parsedOutput", "structuredContent", "data", "chart"]) if (object[key] !== undefined) visit(object[key], depth + 1);
    if (Array.isArray(object.charts)) for (const item of object.charts.slice(0, 8)) visit(item, depth + 1);
  };
  for (const value of chartInputs(result)) visit(value, 0);
  const unique = [...new Map(found.map(chart => [JSON.stringify(chart), chart])).values()];
  const artifacts = [...(message.charts ?? [])];
  for (const [index, spec] of unique.entries()) {
    const id = `${result.id}:chart:${index}`;
    if (artifacts.length < 8 && !artifacts.some(item => item.id === id)) artifacts.push({ id, spec });
  }
  return artifacts.length ? { ...message, charts: artifacts } : message;
}
function chartInputs(result: Extract<PublicMessage, { role: "tool" }>) {
  const values: unknown[] = [];
  for (const block of result.content) {
    if (block.type === "json") values.push(block.data);
    else if (block.type === "text" && block.text.length <= 65536) {
      try { values.push(JSON.parse(block.text) as unknown); } catch { /* ordinary text */ }
    }
  }
  return values;
}
