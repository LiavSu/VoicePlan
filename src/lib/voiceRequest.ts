export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

export function recordingFilename(mimeType: string): string {
  const extension = mimeType.includes("mp4") ? "mp4"
    : mimeType.includes("ogg") ? "ogg"
    : mimeType.includes("wav") ? "wav" : "webm";
  return `recording.${extension}`;
}

// Use a timer-backed controller for older mobile browsers too. Keep the timer
// active while reading the body: receiving headers is not a completed request.
export async function requestJson<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    let data: T & { error?: string };
    try {
      data = await response.json();
    } catch {
      if (controller.signal.aborted) throw new Error("timeout");
      throw new Error("השרת לא הצליח להשלים את הבקשה. ההקלטה נשמרה לניסיון חוזר.");
    }
    if (!response.ok || data.error) {
      throw new Error(data.error || "העיבוד נכשל. אפשר לנסות שוב עם אותה הקלטה.");
    }
    return data;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("העיבוד נמשך זמן רב מדי. ההקלטה נשמרה — לחץ על ניסיון חוזר.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
