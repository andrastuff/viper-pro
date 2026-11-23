"use client";
import { useState } from "react";
import Image from "next/image";

export function markdownImage(text: string, key: number | string) {
  const match = /^!\[([^\]]*)\]\((data:image\/[a-zA-Z0-9+.-]+;base64,[^\s)]+|https?:\/\/[^\s)]+)\)$/.exec(text);
  if (!match?.[2]) return null;
  const src = match[2];
  const alt = match[1] || "Media";
  if (!safeMedia(src)) return <span key={key} className="text-sm text-muted-foreground">{alt}</span>;

  if (isVideoMedia(src)) {
    return (
      <span key={key} className="my-2.5 block overflow-hidden rounded-xl border border-border bg-card/70 p-2 shadow-sm">
        <video controls playsInline preload="metadata" className="mx-auto max-h-[520px] w-auto max-w-full rounded-lg shadow-sm" src={src}>
          Browser Anda tidak mendukung pemutaran video langsung.
        </video>
        <span className="mt-1.5 block text-center text-xs font-medium text-muted-foreground">{alt}</span>
      </span>
    );
  }

  return (
    <span key={key} className="my-2.5 block overflow-hidden rounded-xl border border-border bg-card/60 p-1.5 shadow-sm">
      <Image src={src} alt={alt} width={1200} height={720} unoptimized className="mx-auto max-h-[480px] w-auto max-w-full rounded-lg object-contain" />
      <span className="mt-1 block text-center text-xs text-muted-foreground">{alt}</span>
    </span>
  );
}

function isVideoMedia(src: string): boolean {
  return /\.(mp4|webm|mov)(\?.*)?$/i.test(src) || /\/videos\//i.test(src);
}

function safeMedia(src: string): boolean {
  if (src.length > 2097152) return false;
  if (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(src)) return true;
  try {
    const url = new URL(src);
    if (isVideoMedia(src) && (url.hostname === "localhost" || url.hostname === "127.0.0.1")) return true;
    return url.protocol === "https:" && /(^|\.)duluin\.(com|id)$/.test(url.hostname);
  } catch {
    return false;
  }
}

export function isHtmlCode(code: string, language: string) {
  return language === "html" || (language === "" && /^\s*<(!DOCTYPE|html|svg|canvas|div)/i.test(code));
}

export function HtmlPreviewBlock({ code, language }: { readonly code: string; readonly language: string }) {
  const [preview, setPreview] = useState(false);
  const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
  const document = `<meta http-equiv="Content-Security-Policy" content="${policy}">` + code.slice(0, 65536);
  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <span>{language}</span>
        <button type="button" onClick={() => setPreview(!preview)} className="rounded px-2 py-1 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
          {preview ? "Code" : "Preview"}
        </button>
      </div>
      {preview ? (
        <iframe srcDoc={document} sandbox="" title="Static preview" className="h-80 w-full border-0 bg-white" />
      ) : (
        <pre className="max-w-full overflow-x-auto bg-muted/30 p-3 font-mono text-[13px]"><code>{code}</code></pre>
      )}
    </div>
  );
}
