"use client";

import * as React from "react";
import { updatePrefs, usePrefs } from "@/lib/prefs";
import type { Locale, Dictionary } from "./dictionaries";
import { en } from "./en";
import { id } from "./id";

export const DICTIONARIES: Record<Locale, Dictionary> = { id, en };

export type { Locale, Dictionary };

interface I18nValue {
  readonly locale: Locale;
  readonly t: Dictionary;
  readonly setLocale: (locale: Locale) => void;
}

const setLocale = (locale: Locale) => updatePrefs({ locale });

/** Language comes from the saved preference (Settings → General); <html lang> follows it. */
export function useI18n(): I18nValue {
  const { locale } = usePrefs();
  return React.useMemo(() => ({ locale, t: DICTIONARIES[locale], setLocale }), [locale]);
}

/** Kept for existing call sites; preferences are global, so this only syncs <html lang>. */
export function I18nProvider({ children }: { readonly children: React.ReactNode }) {
  const { locale } = usePrefs();
  React.useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  return <>{children}</>;
}
