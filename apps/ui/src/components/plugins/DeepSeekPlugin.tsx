"use client";

import * as React from "react";
import { useI18n } from "@/lib/i18n";
import { DeepSeekLogo, OpenAILogo } from "./BrandIcons";
import { PluginRow } from "./plugin-ui";
import { ProviderKeyModal, type ProviderKeyTarget } from "./ProviderKeyModal";

const DEEPSEEK: ProviderKeyTarget = { provider: "deepseek", title: "DeepSeek", envName: "DEEPSEEK_API_KEY", fallbackModel: "deepseek-chat" };
const OPENAI: ProviderKeyTarget = { provider: "openai", title: "ChatGPT · OpenAI", envName: "OPENAI_API_KEY", fallbackModel: "gpt-4o" };

function KeyRow({ target, configured, onSaved, logo, label }: {
  readonly target: ProviderKeyTarget;
  readonly configured: boolean;
  readonly onSaved: () => void;
  readonly logo: React.ReactNode;
  readonly label: string;
}) {
  const { locale } = useI18n();
  const id = locale === "id";
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <PluginRow logo={logo} name={target.title}
        detail={configured
          ? (id ? "API key terhubung · klik untuk mengganti" : "API key connected · click to replace")
          : (id ? `Masukkan API key (atau isi ${target.envName} di .env)` : `Enter API key (or set ${target.envName} in .env)`)}
        state={configured ? "connected" : "off"}
        stateLabel={configured ? (id ? "Terhubung" : "Connected") : (id ? "Hubungkan" : "Connect")}
        label={label} onClick={() => setOpen(true)} />
      <ProviderKeyModal target={target} open={open} onClose={() => setOpen(false)} onSaved={onSaved} />
    </>
  );
}

/** Baris DeepSeek di grup "Akun model AI". Status dari keys.deepseek di /account (kunci tidak ditampilkan). */
export function DeepSeekPlugin({ configured, onSaved }: { readonly configured: boolean; readonly onSaved: () => void }) {
  return <KeyRow target={DEEPSEEK} configured={configured} onSaved={onSaved} logo={<DeepSeekLogo />} label="DeepSeek Integration" />;
}

/** Baris ChatGPT (OpenAI API). Status dari keys.openai. */
export function ChatGPTPlugin({ configured, onSaved }: { readonly configured: boolean; readonly onSaved: () => void }) {
  return <KeyRow target={OPENAI} configured={configured} onSaved={onSaved} logo={<OpenAILogo className="text-foreground" />} label="ChatGPT OpenAI Integration" />;
}
