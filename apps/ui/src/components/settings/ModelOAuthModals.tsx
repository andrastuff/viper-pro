"use client";

import * as React from "react";
import { ClaudeCodeModal } from "@/components/plugins/ClaudeCodePlugin";
import { AntigravityModal } from "@/components/plugins/AntigravityPlugin";
import { ChatGptModal } from "@/components/plugins/ChatGptPlugin";
import type { OAuthModalKind } from "./provider-families";

export function ModelOAuthModals({ activeModal, onClose, onConnected }: {
  readonly activeModal: OAuthModalKind | null;
  readonly onClose: () => void;
  readonly onConnected?: (kind: OAuthModalKind) => void;
}) {
  return (
    <>
      {activeModal === "claude" ? (
        <ClaudeCodeModal open onClose={onClose} onConnected={() => onConnected?.("claude")} />
      ) : null}
      {activeModal === "antigravity" ? (
        <AntigravityModal open onClose={onClose} onConnected={() => onConnected?.("antigravity")} />
      ) : null}
      {activeModal === "chatgpt" ? (
        <ChatGptModal open onClose={onClose} onConnected={() => onConnected?.("chatgpt")} />
      ) : null}
    </>
  );
}
