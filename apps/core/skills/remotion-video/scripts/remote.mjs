// Render on GitHub Actions: a temporary PRE-RELEASE in a private repo carries the project in and the video out, then is deleted.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const WORKFLOW = "render-remotion.yml";
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function gh(args, timeout = 600000) {
  try { return execFileSync("gh", args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (error) { throw new Error(`gh ${args[0]} failed: ${String(error.stderr || error.message).trim().slice(-400)}`); }
}

export function renderRepo(config) {
  const repo = String(config.githubRepo || process.env.VIPER_VIDEO_RENDER_REPO || "").trim();
  if (!REPO.test(repo)) throw new Error("Set githubRepo (owner/name) or VIPER_VIDEO_RENDER_REPO for renderOn=github");
  const { visibility } = JSON.parse(gh(["repo", "view", repo, "--json", "visibility"], 60000));
  if (visibility !== "PRIVATE") throw new Error(`Render repo ${repo} must be private: the bundle holds the narration and visuals`);
  return repo;
}

/** Project (package.json, src/), props.json and this job's public/ folder, without node_modules. */
function bundle(runtimeDir, job, propsFile, tag, size) {
  const archive = path.join(path.dirname(propsFile), `${tag}.tar.gz`);
  // Render settings travel as data (validated by the workflow), never as a shell string.
  fs.writeFileSync(path.join(path.dirname(propsFile), "render.json"), JSON.stringify({ crf: size[0] * size[1] > 2560 * 1440 ? 20 : 17 }));
  execFileSync("tar", ["-czf", archive, "-C", runtimeDir, "package.json", "src", `public/${job}`, "-C", path.dirname(propsFile), path.basename(propsFile), "render.json"]);
  return archive;
}

async function findRun(repo, tag, deadline) {
  while (Date.now() < deadline) {
    const runs = JSON.parse(gh(["run", "list", "--repo", repo, "--workflow", WORKFLOW, "--limit", "20", "--json", "databaseId,displayTitle,url"], 60000));
    const run = runs.find((r) => r.displayTitle === `Render ${tag}`);
    if (run) return run;
    await sleep(4000);
  }
  throw new Error(`GitHub Actions did not start ${WORKFLOW} (is it on the default branch of the render repo?)`);
}

/** Downloads video.mp4 into outDir; returns {video, url, seconds}. The release and tag are always removed. */
export async function renderOnGithub({ runtimeDir, job, propsFile, size, repo, outDir, limitMs = 3300000 }) {
  const tag = `remotion-render-${job.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 40)}`;
  const archive = bundle(runtimeDir, job, propsFile, tag, size);
  const started = Date.now();
  gh(["release", "create", tag, archive, "--repo", repo, "--prerelease", "--title", tag, "--notes", "Temporary Viper Remotion bundle; deleted automatically."]);
  try {
    gh(["workflow", "run", WORKFLOW, "--repo", repo, "-f", `release=${tag}`], 60000);
    const run = await findRun(repo, tag, started + 180000);
    for (;;) {
      if (Date.now() > started + limitMs) throw new Error(`Render still running after the time limit: ${run.url}`);
      const state = JSON.parse(gh(["run", "view", String(run.databaseId), "--repo", repo, "--json", "status,conclusion"], 60000));
      if (state.status === "completed") {
        if (state.conclusion !== "success") throw new Error(`GitHub Actions render ${state.conclusion}: ${run.url}`);
        break;
      }
      await sleep(10000);
    }
    fs.mkdirSync(outDir, { recursive: true });
    gh(["release", "download", tag, "--repo", repo, "--pattern", "video.mp4", "--dir", outDir, "--clobber"]);
    return { video: path.join(outDir, "video.mp4"), url: run.url, seconds: Math.round((Date.now() - started) / 1000) };
  } finally {
    fs.rmSync(archive, { force: true });
    try { gh(["release", "delete", tag, "--repo", repo, "--cleanup-tag", "--yes"], 120000); } catch { /* cleanup must not hide the result */ }
  }
}
