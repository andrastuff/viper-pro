# packages/

Shared code for the apps in this monorepo. Empty for now.

Candidates: the chat contract types used by both `apps/core` responses and `apps/ui` (`src/lib/chat/*`), so the two
sides cannot drift. Add a package only when two apps actually import it.
