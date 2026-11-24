import { AGENT_PROFILES, type ProAgentProfile } from "./profiles.js";
import { loadCustomProfiles, type CustomProfile } from "./custom-profiles.js";
import { skillProfiles } from "./skill-profiles.js";

/**
 * Every sub-agent profile the engine and the tier routing see: built-in, then the user's, then those shipped by skills.
 * Earlier sources win a name clash, so a skill can never replace a built-in or a user profile.
 */
export function allProfiles(options: { readonly customFile?: string; readonly skillsDir?: string } = {}): readonly ProAgentProfile[] {
  const result: ProAgentProfile[] = [...AGENT_PROFILES];
  const add = ({ writes, ...profile }: CustomProfile) => {
    if (!result.some(item => item.name === profile.name)) result.push({ ...profile, ...(writes ? { writes } : {}) });
  };
  loadCustomProfiles(options.customFile).forEach(add);
  skillProfiles(options.skillsDir).forEach(({ skill: _skill, ...profile }) => add(profile));
  return result;
}
