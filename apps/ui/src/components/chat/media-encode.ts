const MAX_INLINE_VISION_DIM = 1568;
const MAX_INLINE_IMAGE_B64 = 180_000;

export function extractVideoThumbnail(file: File): Promise<string> {
  return new Promise((resolve) => {
    try {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.src = URL.createObjectURL(file);
      video.muted = true;
      video.playsInline = true;
      video.currentTime = 0.5;
      video.onseeked = () => {
        try {
          const canvas = document.createElement("canvas");
          const width = Math.min(video.videoWidth || 640, 640);
          const height = Math.round((width / (video.videoWidth || 1)) * (video.videoHeight || 1)) || 360;
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx?.drawImage(video, 0, 0, width, height);
          const thumb = canvas.toDataURL("image/jpeg", 0.8);
          URL.revokeObjectURL(video.src);
          resolve(thumb);
        } catch {
          URL.revokeObjectURL(video.src);
          resolve("");
        }
      };
      video.onerror = () => {
        URL.revokeObjectURL(video.src);
        resolve("");
      };
    } catch {
      resolve("");
    }
  });
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

export async function optimizeImageForModel(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  const fallbackMime = file.type || "image/png";
  const raw = await readAsDataUrl(file);
  if (raw.length <= MAX_INLINE_IMAGE_B64 || typeof document === "undefined") {
    return { dataUrl: raw, mimeType: fallbackMime };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, MAX_INLINE_VISION_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) { resolve({ dataUrl: raw, mimeType: fallbackMime }); return; }
        ctx.drawImage(img, 0, 0, width, height);
        const hi = canvas.toDataURL("image/jpeg", 0.85);
        const chosen = hi.length <= MAX_INLINE_IMAGE_B64 ? hi : canvas.toDataURL("image/jpeg", 0.7);
        resolve({ dataUrl: chosen, mimeType: "image/jpeg" });
      } catch {
        resolve({ dataUrl: raw, mimeType: fallbackMime });
      }
    };
    img.onerror = () => resolve({ dataUrl: raw, mimeType: fallbackMime });
    img.src = raw;
  });
}
