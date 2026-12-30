import path from "node:path";
import type { AuthStore } from "../auth/store.js";
import type { EmailStore } from "../channels/email/store.js";
import { AnalystDatabase, analystDatabaseConfig } from "./database.js";
import type { AnalystInboxes } from "./inbox.js";
import { reportConfig } from "./report.js";
import type { AnalystServices } from "./server.js";
import { Studio } from "./studio.js";
import { studioRunner } from "./studio-container.js";

interface AnalystDeps {
  readonly skillsDir: string;
  readonly accounts: Pick<AuthStore, "byActor" | "owner">;
  readonly emails: Pick<EmailStore, "readSaved" | "send">;
  readonly inboxes?: AnalystInboxes;
  readonly env?: NodeJS.ProcessEnv;
}

/** Everything an analyst tool may use. Database and mail credentials stay in here; the model never receives them. */
export function analystServices({ skillsDir, accounts, emails, inboxes, env = process.env }: AnalystDeps): AnalystServices {
  const runner = studioRunner(env);
  return {
    database: openDatabase(env),
    studio: runner && new Studio(runner),
    inboxes,
    report: reportConfig(path.join(skillsDir, "office-docs"), env),
    sendEmail: async (scope, message) => {
      const account = await accounts.byActor(scope.actorId);
      if (!account) throw new Error("Analyst account not found");
      // Its own mail settings win; otherwise the installation's sender (the owner's settings, then VIPER_SMTP_*).
      const sender = await emails.readSaved(account.id) ? account : await accounts.owner() ?? account;
      return emails.send(sender.id, message);
    },
    audit: entry => console.log(JSON.stringify(entry)),
  };
}

/** A mistake in the analyst settings disables only the analyst's queries; it never keeps core from starting. */
function openDatabase(env: NodeJS.ProcessEnv): AnalystDatabase | undefined {
  try {
    const config = analystDatabaseConfig(env);
    return config && new AnalystDatabase(config);
  } catch (error) {
    console.error(JSON.stringify({ event: "viper_analyst_config_invalid", message: (error as Error).message }));
    return undefined;
  }
}
