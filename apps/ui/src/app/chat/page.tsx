import type { Metadata } from "next";
import { ChatScreen } from "@/components/chat/ChatScreen";

export const metadata: Metadata = { title: "Chat" };

/** Full-page chat (sign-in enforced by src/proxy.ts). */
export default function ChatPage() {
  return <ChatScreen variant="page" />;
}
