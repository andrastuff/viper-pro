# UI: downloadable attachments (implemented in apps/ui, UX-DOWNLOADS)

Server side: `apps/core/src/artifacts/*`. UI side: `apps/ui` (monorepo; the old `viper-ui` repo is no longer used for Viper Pro).

## 1. Proxy `/files/*` to the Pro host with the user's login

Browser `<a href>` cannot send a Bearer header, so the UI server (port 3100) proxies and injects the session token:

```
GET  http://localhost:3100/files/<workspaceId>/<token>/<path>   ->   GET http://<VIPER_PRO_HOST>:4400/files/<workspaceId>/<token>/<path>
     Cookie: <ui session>                                             Authorization: Bearer <same token the UI uses for /api/v1/...>
```

- Forward method (GET/HEAD) and the `Range` header; stream the body back; copy status and these response headers:
  `Content-Type, Content-Length, Content-Disposition, Content-Range, Accept-Ranges, Cache-Control, X-Content-Type-Options,
  Content-Security-Policy`.
- No session -> redirect to login (or 401). Never cache, never log the token.
- Status meanings: 200/206 ok, 401 login required, 404 not found or no access (other user/workspace, tampered link),
  410 link expired (ask Viper to publish again), 416 bad range.
- `?inline=1` opens PDF/images/audio/video in the browser; HTML/SVG/text are always downloaded.

## 2. Attachment chips under the assistant bubble

Same component/placement as the existing "file diubah" list, but each item is downloadable.

Sources (dedupe by `downloadUrl`), from tool results of the run that belongs to the bubble:
- `skill_execute` -> `structuredContent.downloads[]`
- `artifact_publish` -> `structuredContent.downloads[]` (`kind: "viper_artifacts_v1"`)

Item shape:
```json
{ "name": "duluin-ojk-memo.pdf", "path": "output/docs/duluin-ojk-memo.pdf", "mime": "application/pdf",
  "bytes": 103637, "downloadUrl": "/files/<ws>/<token>/docs/duluin-ojk-memo.pdf", "expiresAt": "2026-11-29T19:00:00.000Z" }
```

Render: file-type icon (by mime), `name`, human size, download button (`<a href={downloadUrl} download>`), and for
pdf/image an optional "Lihat" action using `downloadUrl + "?inline=1"`. `downloadUrl` is relative: resolve it against the
UI origin, not the Pro host. Show "kedaluwarsa" when `expiresAt` has passed. Markdown links in the message text that
point to `/files/...` should use the same origin and open in a new tab.

## Config (viper-pro)
- `VIPER_FILE_LINK_TTL_HOURS` (default 168 = 7 days). Links are HMAC-signed for workspace + path + expiry with
  `VIPER_PRO_CURSOR_SECRET`; rotating that secret invalidates all links.
- Only files under `<workspace>/output/` with allowed extensions are downloadable.
