/** Sidebar project-folder labels (part of `history`); kept here so dictionaries.ts stays under the line limit. */
export interface ProjectLabels {
  readonly projects: string;
  readonly recents: string;
  readonly newProject: string;
  readonly projectName: string;
  readonly projectOptions: string;
  readonly moveTo: string;
  readonly removeFromProject: string;
  readonly emptyProject: string;
  readonly collapse: string;
  readonly expand: string;
  readonly projectPageChats: string;
  readonly projectPageEmpty: string;
  readonly projectNewChat: string;
  readonly projectPlaceholder: string;
  readonly projectBack: string;
  readonly projectsHomeSub: string;
  readonly sortRecent: string;
  readonly sortName: string;
  readonly projectsSearch: string;
  readonly projectsHomeEmpty: string;
  readonly projectsNoMatch: string;
  readonly chatsCount: (count: number) => string;
  readonly deleteProjectTitle: string;
  readonly deleteProjectDesc: (name: string) => string;
}

/** Sidebar main navigation (Claude-style list). */
export interface NavLabels {
  readonly search: string;
  readonly projects: string;
  readonly artifacts: string;
  readonly searchPlaceholder: string;
  readonly searchActions: string;
  readonly searchRecent: string;
  readonly searchChats: string;
  readonly searchEmpty: string;
  readonly back: string;
  readonly forward: string;
}

/** Artifacts panel tab title without the count (the count is shown next to it). */
export interface ArtifactLabels {
  readonly heading: string;
}
