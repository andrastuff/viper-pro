"""Encode a render plan on GitHub Actions. A temporary PRE-RELEASE in a private repo carries the bundle in and the video out
(no binaries in git history); it is deleted afterwards, also on failure. Uses the `gh` CLI login of this machine."""
import json
import re
import shutil
import subprocess
import tarfile
import time
from pathlib import Path

WORKFLOW = "render-video.yml"
SCRIPTS = ("plan.py", "render.py", "common.py")
REPO_PATTERN = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")


def gh(args, timeout=600):
    if not shutil.which("gh"):
        raise RuntimeError("GitHub CLI (gh) is not installed; install it and run `gh auth login`")
    done = subprocess.run(["gh", *args], capture_output=True, text=True, timeout=timeout)
    if done.returncode != 0:
        raise RuntimeError("gh %s failed: %s" % (args[0], (done.stderr or done.stdout).strip()[-400:]))
    return done.stdout


def render_repo(config):
    import os
    repo = (config.get("githubRepo") or os.environ.get("VIPER_VIDEO_RENDER_REPO") or "").strip()
    if not REPO_PATTERN.match(repo):
        raise ValueError("Set githubRepo (owner/name) or VIPER_VIDEO_RENDER_REPO for renderOn=github")
    visibility = json.loads(gh(["repo", "view", repo, "--json", "visibility"], timeout=60))["visibility"]
    if visibility != "PRIVATE":
        raise ValueError("Render repo %s must be private: the bundle holds the narration and visuals" % repo)
    return repo


def bundle(folder, tag):
    scripts = Path(__file__).resolve().parent
    for name in SCRIPTS:
        shutil.copyfile(scripts / name, folder / name)
    archive = folder.parent / ("%s.tar.gz" % tag)
    with tarfile.open(archive, "w:gz") as tar:
        for item in sorted(folder.iterdir()):
            if item.is_file():
                tar.add(item, arcname=item.name)
    return archive


def find_run(repo, tag, deadline):
    while time.time() < deadline:
        runs = json.loads(gh(["run", "list", "--repo", repo, "--workflow", WORKFLOW, "--limit", "20",
                              "--json", "databaseId,displayTitle,url"], timeout=60))
        for run in runs:
            if run.get("displayTitle") == "Render %s" % tag:
                return run
        time.sleep(4)
    raise RuntimeError("GitHub Actions did not start the render workflow (is %s on the default branch?)" % WORKFLOW)


def wait(repo, run, deadline):
    while time.time() < deadline:
        state = json.loads(gh(["run", "view", str(run["databaseId"]), "--repo", repo, "--json", "status,conclusion"], timeout=60))
        if state["status"] == "completed":
            return state["conclusion"]
        time.sleep(10)
    raise RuntimeError("Render still running after the time limit: %s" % run["url"])


def render_on_github(folder, repo, tag, limit_s=3300):
    """(video path, run url, seconds). The release and its tag are always removed."""
    tag = "%s-%d" % (tag, int(time.time()))
    archive = bundle(Path(folder), tag)
    started = time.time()
    gh(["release", "create", tag, str(archive), "--repo", repo, "--prerelease", "--title", tag,
        "--notes", "Temporary Viper video render bundle; deleted automatically."])
    try:
        gh(["workflow", "run", WORKFLOW, "--repo", repo, "-f", "release=%s" % tag], timeout=60)
        run = find_run(repo, tag, started + 180)
        conclusion = wait(repo, run, started + limit_s)
        if conclusion != "success":
            raise RuntimeError("GitHub Actions render %s: %s" % (conclusion, run["url"]))
        target = Path(folder) / "remote"
        target.mkdir(exist_ok=True)
        gh(["release", "download", tag, "--repo", repo, "--pattern", "video.*", "--dir", str(target), "--clobber"])
        return target / "video.mp4", run["url"], round(time.time() - started)
    finally:
        archive.unlink(missing_ok=True)
        try:
            gh(["release", "delete", tag, "--repo", repo, "--cleanup-tag", "--yes"], timeout=120)
        except Exception:  # noqa: BLE001 - cleanup must not hide the render result or error
            pass
