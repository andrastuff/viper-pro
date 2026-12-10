"use client";

import * as React from "react";
import { MoreHorizontal } from "lucide-react";
import { Menu } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

/** The "⋯" button beside a bubble's actions; its items come from the role-specific meta (assistant / user). */
export function MessageMetaMenu({ label, align = "start", children }: {
  readonly label: string; readonly align?: "start" | "end"; readonly children: React.ReactNode;
}) {
  return (
    <Menu align={align} className="w-max max-w-56" trigger={({ toggle, open, ref, ...aria }) => (
      <button ref={ref} type="button" onClick={toggle} aria-label={label} title={label} {...aria}
        className={cn("flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground",
          "focus-visible:ring-2 focus-visible:ring-ring", open && "bg-accent text-foreground")}>
        <MoreHorizontal className="size-4" />
      </button>
    )}>
      {children}
    </Menu>
  );
}

/** A short problem after a branch action (busy, unfinished turn, failed request), dismissible. */
export function BranchProblem({ text, onDismiss }: { readonly text: string | null; readonly onDismiss: () => void }) {
  if (!text) return null;
  return (
    <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
      <span>{text}</span>
      <button type="button" onClick={onDismiss} className="underline underline-offset-2 hover:text-foreground">OK</button>
    </p>
  );
}
