"""Instagram Reels through the official Graph API: verify the account, publish a local MP4 as a Reel (resumable upload, no
public hosting needed), and read insights for one Reel or the latest Reels. Publishing requires confirm=true."""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

VERSION = os.environ.get("INSTAGRAM_GRAPH_VERSION", "v23.0")
REEL_METRICS = "reach,views,likes,comments,shares,saved,total_interactions,ig_reels_avg_watch_time,ig_reels_video_view_total_time"
MAX_CAPTION = 2200
MAX_HASHTAGS = 30


def workspace_path(root, value):
    base = Path(root).resolve()
    target = (base / value).resolve()
    if target != base and base not in target.parents:
        raise ValueError("Path must stay inside the workspace")
    return target


def credentials():
    token = os.environ.get("INSTAGRAM_ACCESS_TOKEN", "").strip()
    user = os.environ.get("INSTAGRAM_USER_ID", "").strip()
    if not token or not user.isdigit():
        raise RuntimeError("Set INSTAGRAM_ACCESS_TOKEN and INSTAGRAM_USER_ID (numeric) in .env and add both to VIPER_SKILL_ENV_ALLOWLIST")
    host = os.environ.get("INSTAGRAM_GRAPH_HOST", "graph.facebook.com").strip()
    if host not in ("graph.facebook.com", "graph.instagram.com"):
        raise RuntimeError("INSTAGRAM_GRAPH_HOST must be graph.facebook.com or graph.instagram.com")
    return token, user, "https://%s/%s" % (host, VERSION)


def call(method, url, token, params=None, data=None, headers=None, timeout=120):
    query = dict(params or {})
    if data is None:
        query["access_token"] = token
    full = url + ("?" + urllib.parse.urlencode(query) if query else "")
    request = urllib.request.Request(full, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        try:
            message = json.load(error).get("error", {}).get("message", "")
        except Exception:  # noqa: BLE001
            message = ""
        raise RuntimeError("Instagram API HTTP %s: %s" % (error.code, message[:240])) from None


def check_caption(caption):
    caption = (caption or "").strip()
    if len(caption) > MAX_CAPTION:
        raise ValueError("Caption is %d characters; Instagram allows %d" % (len(caption), MAX_CAPTION))
    if caption.count("#") > MAX_HASHTAGS:
        raise ValueError("Instagram allows at most %d hashtags" % MAX_HASHTAGS)
    return caption


def account():
    token, user, base = credentials()
    info = call("GET", "%s/%s" % (base, user), token, {"fields": "username,name,followers_count,media_count"})
    return {"status": "success", "action": "check", **info}


def wait_ready(base, token, container, limit_s=600):
    deadline = time.time() + limit_s
    while time.time() < deadline:
        state = call("GET", "%s/%s" % (base, container), token, {"fields": "status_code,status"})
        code = state.get("status_code")
        if code == "FINISHED":
            return
        if code in ("ERROR", "EXPIRED"):
            raise RuntimeError("Instagram could not process the video: %s" % state.get("status", code))
        time.sleep(5)
    raise RuntimeError("Instagram is still processing the video after %d s" % limit_s)


def publish(params, root):
    video = workspace_path(root, params.get("video", ""))
    if not video.is_file() or video.suffix.lower() != ".mp4":
        raise ValueError("video must be an .mp4 file in the workspace")
    caption = check_caption(params.get("caption"))
    plan = {"video": str(video.relative_to(root)), "sizeMB": round(video.stat().st_size / 1e6, 1), "caption": caption,
            "shareToFeed": bool(params.get("shareToFeed", True))}
    if not params.get("confirm"):
        return {"status": "needs_confirmation", "action": "publish", "plan": plan,
                "message": "Show the user the video, caption and account, then call again with confirm=true after an explicit yes."}
    token, user, base = credentials()
    created = call("POST", "%s/%s/media" % (base, user), token, {"media_type": "REELS", "upload_type": "resumable", "caption": caption,
                                                                  "share_to_feed": "true" if plan["shareToFeed"] else "false",
                                                                  **({"thumb_offset": int(params["thumbOffsetMs"])} if params.get("thumbOffsetMs") else {})})
    container, upload_uri = created["id"], created["uri"]
    data = video.read_bytes()
    call("POST", upload_uri, token, data=data, timeout=900,
         headers={"Authorization": "OAuth %s" % token, "offset": "0", "file_size": str(len(data))})
    wait_ready(base, token, container)
    media = call("POST", "%s/%s/media_publish" % (base, user), token, {"creation_id": container})
    link = call("GET", "%s/%s" % (base, media["id"]), token, {"fields": "permalink,timestamp"})
    return {"status": "success", "action": "publish", "mediaId": media["id"], **link, **plan}


def insights(params):
    token, user, base = credentials()
    if params.get("mediaId"):
        ids = [str(params["mediaId"])]
    else:
        recent = call("GET", "%s/%s/media" % (base, user), token, {"fields": "id,media_product_type", "limit": 25})
        ids = [m["id"] for m in recent.get("data", []) if m.get("media_product_type") == "REELS"][: int(params.get("limit") or 5)]
    out = []
    for media in ids:
        meta = call("GET", "%s/%s" % (base, media), token, {"fields": "caption,permalink,timestamp"})
        rows = call("GET", "%s/%s/insights" % (base, media), token, {"metric": REEL_METRICS}).get("data", [])
        metrics = {row["name"]: (row.get("values") or [{}])[0].get("value") for row in rows}
        views = metrics.get("views") or 0
        if views and metrics.get("total_interactions") is not None:
            metrics["engagement_rate_pct"] = round(100 * metrics["total_interactions"] / views, 2)
        out.append({"mediaId": media, "caption": (meta.get("caption") or "")[:120], "permalink": meta.get("permalink"),
                    "timestamp": meta.get("timestamp"), **metrics})
    return {"status": "success", "action": "insights", "reels": out}


def main():
    params = json.loads(os.environ.get("VIPER_SKILL_PARAMS", "{}"))
    root = Path(os.environ.get("VIPER_PRO_WORKSPACE_ROOT") or os.getcwd()).resolve()
    action = params.get("action", "check")
    if action == "check":
        return account()
    if action == "publish":
        return publish(params, root)
    if action == "insights":
        return insights(params)
    raise ValueError("action must be check, publish or insights")


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=True))
    except Exception as error:
        print(json.dumps({"status": "error", "error": str(error)[:400]}))
        sys.exit(1)
