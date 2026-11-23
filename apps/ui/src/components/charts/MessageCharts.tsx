import type { ChatMessage } from "@/lib/chat/types";
import { ChartCard } from "./ChartCard";
export function MessageCharts({ message }: { readonly message: ChatMessage }) {
  return message.charts?.map(chart => <ChartCard key={chart.id} spec={chart.spec} />);
}
