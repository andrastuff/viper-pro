import type { Metadata } from "next";
import { EmbedScreen } from "@/components/chat/EmbedScreen";

export const metadata: Metadata = { title: "Panel", robots: { index: false } };

/** Panel for other web apps, loaded only inside the embed.js iframe (see docs/architecture.md). */
export default function EmbedPage() {
  return <EmbedScreen />;
}
