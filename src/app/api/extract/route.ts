import { getServerSession } from "next-auth";
import type { NextRequest } from "next/server";
import { google } from "googleapis";
import { authOptions } from "@/lib/auth";
import type { Task } from "@/store/useTaskStore";
import { runWithFallback, LLMGatewayError, type ActiveAI } from "@/lib/llmGateway";

export const maxDuration = 60;

interface ExtractErrorResponse {
  error: string;
}

interface BusyBlock {
  title: string;
  start: string;
  end: string;
}

async function fetchBusyBlocks(accessToken: string): Promise<BusyBlock[]> {
  try {
    const oauth2Client = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET
    );
    oauth2Client.setCredentials({ access_token: accessToken });
    const calendar = google.calendar({ version: "v3", auth: oauth2Client });

    const now = new Date();
    const timeMax = new Date(now.getTime() + 72 * 60 * 60 * 1000);

    const res = await calendar.events.list({
      calendarId: "primary",
      timeMin: now.toISOString(),
      timeMax: timeMax.toISOString(),
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 50,
    }, { timeout: 8_000, retry: false });

    return (res.data.items ?? [])
      .filter((e) => e.start?.dateTime && e.end?.dateTime)
      .map((e) => ({
        title: e.summary ?? "Busy",
        start: e.start!.dateTime!,
        end: e.end!.dateTime!,
      }));
  } catch (err) {
    console.error("[VoicePlan] CALENDAR FETCH FAILED:", err);
    return [];
  }
}

function buildSystemPrompt(currentDateTime: string, busyBlocks: BusyBlock[]): string {
  const blocksContext = JSON.stringify(busyBlocks.length > 0 ? busyBlocks : []);

  return `You are an expert cognitive scheduling assistant. The user transcript will be in Hebrew.

CURRENT TIME ANCHOR: ${currentDateTime}
SCHEDULED BUSY BLOCKS (next 72 hours, JSON array):
${blocksContext}

---
COGNITIVE SCHEDULING RULES:

1. COLLISION RESOLUTION: If a task's requested time overlaps with any busy block, autonomously move it to the NEXT logical non-overlapping future slot (minimum 15-minute gap after the busy block ends). Always choose the closest available slot.

2. HARD BLOCKS vs SOFT TASKS:
   - Hard Blocks are physical/immovable commitments: driving, gym, medical appointments, client meetings, surgeries. ZERO overlap is allowed — schedule strictly around them.
   - Soft Tasks are background-compatible activities: listening to a podcast, reading articles, light review work. These MAY run concurrently with non-conflicting tasks but NEVER during a Hard Block.

3. TIMEZONE SAFETY: Preserve the exact UTC offset present in the currentDateTime anchor for all generated ISO 8601 datetime strings. Do NOT convert to UTC (never use "Z" suffix unless the anchor itself is UTC).

4. HEBREW PARSING — resolve relative expressions using the currentDateTime anchor:
   - 'היום' = today, 'מחר' = tomorrow, 'מחרתיים' = day after tomorrow
   - 'יום שני/שלישי/רביעי/חמישי/שישי/שבת/ראשון' = respective weekday
   - 'דחוף' / 'היום' → urgency: "high"
   - 'השבוע' / 'בקרוב' / 'בהקדם' → urgency: "normal"
   - If no specific time is mentioned, default to next business day at 09:00 local time.

5. TASK EXTRACTION: Extract every distinct task mentioned. Do NOT merge tasks. Preserve titles in Hebrew exactly as spoken.

6. SOFT NIGHT CONSTRAINTS (CRITICAL):
   - The night window is 22:00–06:00 local time.
   - You MUST NEVER default, guess, or auto-resolve a task into the night window. Generic / floating tasks ALWAYS land between 06:00 and 22:00 local time.
   - Scheduling INSIDE 22:00–06:00 is permitted ONLY when the user's transcript explicitly states a night time — e.g. "ב-23:00 בלילה", "ב-2 בלילה", "ב-5 לפנות בוקר", "בחצות", "אחרי חצות". In that case, honor the explicit time exactly.
   - If a collision push would land a task inside the night window, instead skip the night window entirely and schedule for 06:00 the next morning (or the next free daylight slot).
   - When 09:00 default is unavailable, prefer the nearest free slot still inside 06:00–22:00.

7. OUTPUT FIELDS:
   - "id": always "" (the server assigns UUIDs)
   - "wasRescheduled": true ONLY when you moved the time due to a conflict with a busy block
   - "conflictReason": a short Hebrew explanation when wasRescheduled is true (e.g. "הוזז ל-13:00 עקב התנגשות עם 'פגישת צוות'"), otherwise null
   - "floating": true when the transcript mentions NO specific time at all (e.g. "תזכיר לי להתקשר לאמא"). For floating tasks, set datetime to the default 09:00 next-business-day anchor but keep floating=true so the UI can surface it separately. false when a time was specified or strongly implied.

Return ONLY valid JSON — no markdown, no commentary:
{ "tasks": [ { "id": "", "title": string, "datetime": string, "urgency": "low"|"normal"|"high", "status": "pending", "wasRescheduled": boolean, "conflictReason": string | null, "floating": boolean } ] }`;
}

export async function POST(request: NextRequest): Promise<Response> {
  let text: string;
  let currentDateTime: string;
  try {
    const body = (await request.json()) as { text?: unknown; currentDateTime?: unknown };
    if (typeof body.text !== "string" || !body.text.trim()) {
      const err: ExtractErrorResponse = { error: "Request body must contain a non-empty 'text' string." };
      return Response.json(err, { status: 400 });
    }
    text = body.text.trim();
    currentDateTime = typeof body.currentDateTime === "string" ? body.currentDateTime : new Date().toString();
  } catch {
    const err: ExtractErrorResponse = { error: "Invalid JSON body." };
    return Response.json(err, { status: 400 });
  }

  let busyBlocks: BusyBlock[] = [];
  try {
    const session = await getServerSession(authOptions);
    if (session?.accessToken) {
      busyBlocks = await fetchBusyBlocks(session.accessToken);
    }
  } catch (err) {
    console.error("[VoicePlan] getServerSession FAILED:", err);
  }

  const systemPrompt = buildSystemPrompt(currentDateTime, busyBlocks);

  let content: string;
  let activeAI: ActiveAI;
  try {
    const result = await runWithFallback({
      systemPrompt,
      userPrompt: text,
      responseMimeType: "application/json",
    });
    content = result.text;
    activeAI = result.activeAI;
  } catch (err) {
    const msg = err instanceof LLMGatewayError ? err.message : err instanceof Error ? err.message : "LLM gateway failure.";
    console.error("[VoicePlan] LLM gateway error:", err);
    return Response.json({ error: msg } satisfies ExtractErrorResponse, { status: 502 });
  }

  let parsed: { tasks?: unknown[] };
  try {
    parsed = JSON.parse(content) as { tasks?: unknown[] };
  } catch {
    return Response.json(
      { error: "Failed to parse JSON from LLM response." } satisfies ExtractErrorResponse,
      { status: 500 }
    );
  }

  const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
  const tasks: Task[] = rawTasks
    .filter((t): t is Record<string, unknown> => typeof t === "object" && t !== null)
    .map((t) => ({
      id: crypto.randomUUID(),
      title: typeof t.title === "string" ? t.title : "",
      datetime: typeof t.datetime === "string" ? t.datetime : new Date().toISOString(),
      urgency: (["low", "normal", "high"].includes(t.urgency as string) ? t.urgency : "normal") as Task["urgency"],
      status: "pending" as const,
      wasRescheduled: t.wasRescheduled === true,
      conflictReason: typeof t.conflictReason === "string" ? t.conflictReason : null,
      floating: t.floating === true,
    }));

  return Response.json({ tasks, activeAI });
}
