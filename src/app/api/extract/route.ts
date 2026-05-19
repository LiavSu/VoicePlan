import { getServerSession } from "next-auth";
import type { NextRequest } from "next/server";
import { google } from "googleapis";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { authOptions } from "@/lib/auth";
import type { Task } from "@/store/useTaskStore";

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
    });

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

6. OUTPUT FIELDS:
   - "id": always "" (the server assigns UUIDs)
   - "wasRescheduled": true ONLY when you moved the time due to a conflict with a busy block
   - "conflictReason": a short Hebrew explanation when wasRescheduled is true (e.g. "הוזז ל-13:00 עקב התנגשות עם 'פגישת צוות'"), otherwise null

Return ONLY valid JSON — no markdown, no commentary:
{ "tasks": [ { "id": "", "title": string, "datetime": string, "urgency": "low"|"normal"|"high", "status": "pending", "wasRescheduled": boolean, "conflictReason": string | null } ] }`;
}

export async function POST(request: NextRequest): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const body: ExtractErrorResponse = { error: "Gemini API key is not configured." };
    return Response.json(body, { status: 500 });
  }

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

  // Pre-fetch Google Calendar busy blocks if the user has an active session.
  let busyBlocks: BusyBlock[] = [];
  try {
    const session = await getServerSession(authOptions);
    console.log("[VoicePlan] SESSION USER:", session?.user?.email ?? "none");
    console.log("[VoicePlan] ACCESS TOKEN PRESENT:", !!session?.accessToken);

    if (session?.accessToken) {
      busyBlocks = await fetchBusyBlocks(session.accessToken);
    } else {
      console.warn("[VoicePlan] No accessToken in session — Gemini will receive empty schedule context.");
    }
  } catch (err) {
    console.error("[VoicePlan] getServerSession FAILED:", err);
  }

  console.log("[VoicePlan] FETCHED BUSY BLOCKS:", JSON.stringify(busyBlocks, null, 2));

  const systemPrompt = buildSystemPrompt(currentDateTime, busyBlocks);

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: "gemini-2.5-flash",
    systemInstruction: systemPrompt,
    generationConfig: {
      responseMimeType: "application/json",
    },
  });

  let content: string;
  try {
    const result = await model.generateContent(text);
    content = result.response.text();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gemini API error.";
    console.error("[VoicePlan] GEMINI API ERROR:", err);
    return Response.json({ error: message } satisfies ExtractErrorResponse, { status: 502 });
  }

  if (!content) {
    return Response.json({ error: "Gemini returned an empty response." } satisfies ExtractErrorResponse, { status: 500 });
  }

  console.log("[VoicePlan] LLM JSON RESPONSE:", content);

  let parsed: { tasks?: unknown[] };
  try {
    parsed = JSON.parse(content) as { tasks?: unknown[] };
  } catch {
    return Response.json({ error: "Failed to parse JSON from Gemini response." } satisfies ExtractErrorResponse, { status: 500 });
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
    }));

  return Response.json({ tasks });
}
