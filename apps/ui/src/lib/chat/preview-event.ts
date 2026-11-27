export interface ActivePreviewDoc {
  readonly name: string;
  readonly url: string;
  readonly mime?: string;
  readonly bytes?: number;
}

export function openRightPreview(doc: ActivePreviewDoc): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ActivePreviewDoc>("viper:open-preview", { detail: doc }));
}
