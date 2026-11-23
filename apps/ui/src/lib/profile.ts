"use client";

import { useEffect, useState } from "react";
import { readBrowserToken } from "@/lib/auth/session";

export interface Profile {
  readonly name: string;
  readonly email: string;
}

let cached: Promise<Profile | null> | null = null;

/** Display profile of the signed-in user (via /api/me); null while loading or when unavailable. */
export function useProfile(): Profile | null {
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    let active = true;
    cached ??= loadProfile();
    void cached.then((value) => { if (active) setProfile(value); });
    return () => { active = false; };
  }, []);
  return profile;
}

async function loadProfile(): Promise<Profile | null> {
  const token = readBrowserToken();
  if (!token) return null;
  try {
    const response = await fetch("/api/me", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    if (!response.ok) return null;
    const body = (await response.json()) as Partial<Profile>;
    return { name: String(body.name ?? ""), email: String(body.email ?? "") };
  } catch {
    return null;
  }
}

/** "Ardi Mahendra" → "AM"; empty → "?". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0]![0]! + (parts.length > 1 ? parts.at(-1)![0]! : "")).toUpperCase();
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}
