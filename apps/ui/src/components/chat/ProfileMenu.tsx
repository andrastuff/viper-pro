"use client";

import * as React from "react";
import { ChevronsUpDown, Info, LogOut, Settings } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { initials, useProfile } from "@/lib/profile";
import { readBrowserToken, standaloneAuth } from "@/lib/auth/session";
import { signOut } from "@/lib/auth/pro-auth";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { AboutDialog } from "./AboutDialog";

/** Account button at the bottom of the sidebar; opens upwards: identity, Settings, About, Log out. */
export function ProfileMenu({ onOpenSettings, onOpenAbout }: {
  readonly onOpenSettings: () => void;
  readonly onOpenAbout?: () => void;
}) {
  const { t } = useI18n();
  const profile = useProfile();
  const [localAboutOpen, setLocalAboutOpen] = React.useState(false);
  const name = profile?.name || "—";
  const openAbout = () => {
    if (onOpenAbout) onOpenAbout();
    else setLocalAboutOpen(true);
  };
  const logout = () => {
    // Standalone: revoke the session in viper-pro (not only the cookie), then its sign-in page.
    if (standaloneAuth()) { void signOut(readBrowserToken()).then(() => window.location.assign(new URL("/login", window.location.origin).toString())); return; }
    const launchpad = (process.env.LAUNCHPAD_URL ?? "").replace(/\/$/, "");
    window.location.assign(new URL("/auth/signin?logout=true", launchpad || window.location.origin).toString());
  };
  return (
    <>
      <Menu
        side="top"
        wrapperClassName="w-full"
        className="w-full"
        trigger={({ toggle, ref, ...aria }) => (
          <button
            ref={ref}
            type="button"
            onClick={toggle}
            aria-label={t.profile.menu}
            {...aria}
            className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Avatar name={profile?.name ?? ""} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{name}</span>
              {profile?.email ? <span className="block truncate text-xs text-muted-foreground">{profile.email}</span> : null}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
          </button>
        )}
      >
        <div className="flex items-center gap-2.5 px-2.5 py-2">
          <Avatar name={profile?.name ?? ""} />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{name}</div>
            {profile?.email ? <div className="truncate text-xs text-muted-foreground">{profile.email}</div> : null}
          </div>
        </div>
        <MenuSeparator />
        <MenuItem icon={<Settings />} onSelect={onOpenSettings}>{t.profile.settings}</MenuItem>
        <MenuItem icon={<Info />} onSelect={openAbout}>{t.profile.about}</MenuItem>
        <MenuSeparator />
        <MenuItem icon={<LogOut />} onSelect={logout}>{t.profile.logout}</MenuItem>
      </Menu>
      {onOpenAbout ? null : <AboutDialog open={localAboutOpen} onClose={() => setLocalAboutOpen(false)} />}
    </>
  );
}

export function Avatar({ name, className }: { readonly name: string; readonly className?: string }) {
  return (
    <span aria-hidden className={cn("flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--brand-viper)] text-xs font-semibold text-white", className)}>
      {initials(name)}
    </span>
  );
}
