"use client";

import { useSyncExternalStore } from "react";

/**
 * Sidebar project folders (Claude-style). Per-browser (localStorage) like pinned chats: the host has no project
 * concept yet, so losing this only resets the grouping, never the conversations themselves.
 */
export interface Project {
  readonly id: string;
  readonly name: string;
  readonly pinned: boolean;
  readonly collapsed: boolean;
  readonly conversationIds: readonly string[];
}

const KEY = "viper.projects.v1";
const MAX_PROJECTS = 50;
const MAX_CHATS = 500;
const EMPTY: readonly Project[] = Object.freeze([]);
const listeners = new Set<() => void>();
let current: readonly Project[] | null = null;

function str(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function sanitizeOne(value: Partial<Project> | null): Project | null {
  if (typeof value !== "object" || value === null || !str(value.id) || !str(value.name)) return null;
  const ids = Array.isArray(value.conversationIds) ? value.conversationIds.filter(str).slice(0, MAX_CHATS) : [];
  return { id: value.id, name: value.name.slice(0, 80), pinned: value.pinned === true, collapsed: value.collapsed === true, conversationIds: ids };
}

export function sanitizeProjects(value: unknown): readonly Project[] {
  if (!Array.isArray(value)) return EMPTY;
  return value.map((item) => sanitizeOne(item as Partial<Project>)).filter((item): item is Project => item !== null).slice(0, MAX_PROJECTS);
}

function read(): readonly Project[] {
  if (current) return current;
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
    current = raw ? sanitizeProjects(JSON.parse(raw)) : EMPTY;
  } catch {
    current = EMPTY;
  }
  return current;
}

function write(next: readonly Project[]): void {
  current = sanitizeProjects(next);
  try { window.localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* storage blocked: keep in memory */ }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    current = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useProjects(): readonly Project[] {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

function update(id: string, patch: (project: Project) => Project): void {
  write(read().map((project) => (project.id === id ? patch(project) : project)));
}

export function createProject(name: string): string {
  const id = `p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  write([{ id, name: name.trim() || "Project", pinned: false, collapsed: false, conversationIds: [] }, ...read()]);
  return id;
}

export function renameProject(id: string, name: string): void {
  if (name.trim()) update(id, (project) => ({ ...project, name: name.trim() }));
}

/** Removes only the folder; its conversations return to Recents. */
export function deleteProject(id: string): void {
  write(read().filter((project) => project.id !== id));
}

export function toggleProjectPinned(id: string): void {
  update(id, (project) => ({ ...project, pinned: !project.pinned }));
}

export function toggleProjectCollapsed(id: string): void {
  update(id, (project) => ({ ...project, collapsed: !project.collapsed }));
}

/** Moves a conversation into a project (or out of every project when projectId is null). */
export function moveConversation(conversationId: string, projectId: string | null): void {
  write(read().map((project) => {
    const without = project.conversationIds.filter((id) => id !== conversationId);
    return { ...project, conversationIds: project.id === projectId ? [conversationId, ...without] : without };
  }));
}

/** Pseudo project id: the page listing every project (the sidebar "Projects" item). */
export const PROJECTS_HOME = "__projects__";

/** Window event: open the project page (detail: { id }). ChatScreen resets the chat and shows the page. */
export const OPEN_PROJECT_EVENT = "viper:open-project";

let openProjectId: string | null = null;
const openListeners = new Set<() => void>();

/** The project whose page is shown instead of a chat (not persisted; a reload returns to the chat). */
export function setOpenProject(id: string | null): void {
  if (openProjectId === id) return;
  openProjectId = id;
  openListeners.forEach((listener) => listener());
}

function subscribeOpen(listener: () => void): () => void {
  openListeners.add(listener);
  return () => { openListeners.delete(listener); };
}

export function useOpenProjectId(): string | null {
  return useSyncExternalStore(subscribeOpen, () => openProjectId, () => null);
}

/** A chat started from a project page: once it gets an id, ChatScreen files it into this project. */
let pendingProjectId: string | null = null;
export function setPendingProject(id: string | null): void { pendingProjectId = id; }
export function takePendingProject(): string | null {
  const id = pendingProjectId;
  pendingProjectId = null;
  return id;
}

export function projectOf(projects: readonly Project[], conversationId: string): Project | undefined {
  return projects.find((project) => project.conversationIds.includes(conversationId));
}
