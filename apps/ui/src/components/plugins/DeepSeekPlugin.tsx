"use client";

import * as React from "react";
import { DeepSeekLogo, OpenAILogo } from "./BrandIcons";
import { PluginRow } from "./plugin-ui";

/** Baris DeepSeek di grup "Akun model AI". Status dari keys.deepseek di /account (kunci tidak ditampilkan). */
export function DeepSeekPlugin({ configured }: { readonly configured: boolean }) {
  return (
    <PluginRow
      logo={<DeepSeekLogo />}
      name="DeepSeek"
      detail={configured ? "API key terhubung · model DeepSeek tersedia" : "Masukkan DEEPSEEK_API_KEY di .env atau pengaturan"}
      state={configured ? "connected" : "off"}
      stateLabel={configured ? "Terhubung" : "Hubungkan"}
      label="DeepSeek Integration"
    />
  );
}

/** Baris ChatGPT (OpenAI API). Status dari keys.openai. */
export function ChatGPTPlugin({ configured }: { readonly configured: boolean }) {
  return (
    <PluginRow
      logo={<OpenAILogo className="text-foreground" />}
      name="ChatGPT · OpenAI"
      detail={configured ? "API key terhubung · model GPT tersedia" : "Masukkan OPENAI_API_KEY di .env atau pengaturan"}
      state={configured ? "connected" : "off"}
      stateLabel={configured ? "Terhubung" : "Hubungkan"}
      label="ChatGPT OpenAI Integration"
    />
  );
}
