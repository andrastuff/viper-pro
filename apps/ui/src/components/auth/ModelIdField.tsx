"use client";

import { useId } from "react";
import type { ProviderChoice } from "@/lib/auth/pro-auth";
import { Field } from "./AuthShell";

export function ModelIdField({ label, value, onChange, provider }: {
  readonly label: string; readonly value: string; readonly onChange: (value: string) => void;
  readonly provider: ProviderChoice | undefined;
}) {
  const list = useId();
  return (
    <>
      <Field label={label} value={value} list={list} onChange={event => onChange(event.target.value)}
        placeholder={provider?.id === "ollama" ? "qwen3:8b" : provider?.models[0]?.id}
        hint={provider?.requiresApiKey === false ? provider.disabledReason : undefined}
        maxLength={128} autoComplete="off" spellCheck={false} required />
      <datalist id={list}>
        {provider?.models.map(model => <option key={model.id} value={model.id} label={model.name} />)}
      </datalist>
    </>
  );
}
