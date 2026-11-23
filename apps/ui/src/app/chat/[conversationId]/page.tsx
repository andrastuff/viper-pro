import type { Metadata } from "next";
import { ChatScreen } from "@/components/chat/ChatScreen";

export const metadata: Metadata = { title: "Chat" };

/** Opens one conversation; ChatScreen reads the id from the URL on the client. */
export default function ConversationPage() {
  return <ChatScreen variant="page" />;
}
