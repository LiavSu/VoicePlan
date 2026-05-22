import { getServerSession } from "next-auth";
import type { NextRequest } from "next/server";
import { google, type calendar_v3 } from "googleapis";
import { authOptions } from "@/lib/auth";
import type { Task } from "@/store/useTaskStore";
import { runWithFallback, type ActiveAI } from "@/lib/llmGateway";

// ─── Shared helpers ──────────────────────────────────────────────────────────

interface SyncErrorResponse {
  error: string;
}

interface BusyBlock {
  title: string;
  start: string; // ISO
  end: string;   // ISO
}

interface ConcurrencyVerdict {
  canRunConcurrently: boolean;
  reasoning: string;
}

interface ConflictReport {
  taskId: string;
  taskTitle: string;
  conflictingEvent: BusyBlock;
  verdict: ConcurrencyVerdict;
  action: "inserted_concurrently" | "skipped_needs_reschedule" | "inserted_no_conflict";
  suggestedTime?: string;
}

function buildOAuthClient(accessToken: string) {
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
  );
  oauth2Client.setCredentials({ access_token: accessToken });
  return oauth2Client;
}

async function requireSession(): Promise<{ accessToken: string } | Response> {
  const session = await getServerSession(authOptions);
  if (!session) {
    return Response.json(
      { error: "Unauthorized — please sign in with Google first." } satisfies SyncErrorResponse,
      { status: 401 }
    );
  }
  if (!session.accessToken) {
    return Response.json(
      { error: "No Google access token in session. Please sign out and sign back in." } satisfies SyncErrorResponse,
      { status: 401 }
    );
  }
  return { accessToken: session.accessToken };
}

// Fetch every timed event in the day containing `targetDay`.
async function fetchDayBusyBlocks(
  calendar: calendar_v3.Calendar,
  targetDay: Date
): Promise<BusyBlock[]> {
  const start = new Date(targetDay);
  start.setHours(0, 0, 0, 0);
  const end = new Date(targetDay);
  end.setHours(23, 59, 59, 999);

  try {
    const res = await calendar.events.list({
      calendarId: "primary",
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 100,
    });

    return (res.data.items ?? [])
      .filter((e) => e.start?.dateTime && e.end?.dateTime)
      .map((e) => ({
        title: e.summary ?? "Busy",
        start: e.start!.dateTime!,
        end: e.end!.dateTime!,
      }));
  } catch (err) {
    console.error("[VoicePlan] fetchDayBusyBlocks failed:", err);
    return [];
  }
}

function overlaps(aStart: Date, aEnd: Date, bStart: string, bEnd: string): boolean {
  const bs = new Date(bStart).getTime();
  const be = new Date(bEnd).getTime();
  return aStart.getTime() < be && aEnd.getTime() > bs;
}

// Ask the LLM gateway (Gemini → Grok fallback) whether the proposed task and
// an existing busy block can multitask.
async function askLLMCanRunConcurrently(
  proposed: { title: string; start: string; end: string },
  existing: BusyBlock
): Promise<{ verdict: ConcurrencyVerdict; activeAI: ActiveAI | null }> {
  const systemPrompt = `You are a cognitive scheduling assistant. Given TWO events that overlap in time, decide whether a human can realistically perform BOTH at the same time (multitask).

RULES:
- Hard / immovable tasks (driving, gym, medical, in-person meeting, surgery, sleep, sex, cooking with heat) → cannot run concurrently with anything that requires attention.
- A Hard task MAY pair with a passive Soft task (listening to a podcast while driving, audiobook while walking).
- Two attention-demanding tasks (writing code AND a meeting; two phone calls) → CANNOT run concurrently.
- Be conservative: if in doubt, say no.

Respond ONLY with strict JSON:
{ "canRunConcurrently": boolean, "reasoning": "short Hebrew explanation (max 120 chars)" }`;

  const userPayload = JSON.stringify({
    proposedTask: proposed,
    existingEvent: existing,
  });

  try {
    const { text, activeAI } = await runWithFallback({
      systemPrompt,
      userPrompt: userPayload,
      responseMimeType: "application/json",
    });
    const parsed = JSON.parse(text) as Partial<ConcurrencyVerdict>;
    return {
      verdict: {
        canRunConcurrently: parsed.canRunConcurrently === true,
        reasoning:
          typeof parsed.reasoning === "string" && parsed.reasoning.trim()
            ? parsed.reasoning.trim()
            : "אין נימוק זמין.",
      },
      activeAI,
    };
  } catch (err) {
    console.error("[VoicePlan] askLLMCanRunConcurrently failed:", err);
    return {
      verdict: {
        canRunConcurrently: false,
        reasoning: "שגיאה בבדיקת מקביליות — נדרש תזמון מחדש.",
      },
      activeAI: null,
    };
  }
}

// Pick the first daylight-hour (06:00–22:00) gap >= durationMs after the
// conflicting block ends. Pushes past 22:00 to next 06:00.
function suggestNextSlot(
  conflictEnd: string,
  dayBusy: BusyBlock[],
  durationMs = 60 * 60 * 1000
): string {
  let cursor = new Date(new Date(conflictEnd).getTime() + 15 * 60 * 1000);

  const jumpToNextMorning = () => {
    const next = new Date(cursor);
    next.setDate(next.getDate() + 1);
    next.setHours(6, 0, 0, 0);
    cursor = next;
  };

  for (let i = 0; i < 96; i++) {
    const hour = cursor.getHours();
    if (hour >= 22) { jumpToNextMorning(); continue; }
    if (hour < 6)  { cursor.setHours(6, 0, 0, 0); continue; }

    const candidateEnd = new Date(cursor.getTime() + durationMs);
    if (candidateEnd.getHours() >= 22 && candidateEnd.getDate() === cursor.getDate()) {
      jumpToNextMorning();
      continue;
    }

    const blocking = dayBusy.find((b) => overlaps(cursor, candidateEnd, b.start, b.end));
    if (!blocking) return cursor.toISOString();

    cursor = new Date(new Date(blocking.end).getTime() + 15 * 60 * 1000);
  }
  return cursor.toISOString();
}

// ─── POST — bulk insert tasks with concurrency check ─────────────────────────

interface SyncRequestBody {
  tasks: Task[];
  timezone?: string;
}

interface SyncSuccessResponse {
  synced: number;
  eventIds: string[];
  taskEventMap: Record<string, string>;
  conflicts: ConflictReport[];
  activeAI: ActiveAI | null;
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export async function POST(request: NextRequest): Promise<Response> {
  const auth = await requireSession();
  if (auth instanceof Response) return auth;

  let body: SyncRequestBody;
  try {
    body = (await request.json()) as SyncRequestBody;
  } catch {
    return Response.json({ error: "Invalid JSON body." } satisfies SyncErrorResponse, { status: 400 });
  }

  const { tasks, timezone = "Asia/Jerusalem" } = body;

  if (!Array.isArray(tasks) || tasks.length === 0) {
    return Response.json(
      { error: "Request body must contain a non-empty 'tasks' array." } satisfies SyncErrorResponse,
      { status: 400 }
    );
  }

  const calendar = google.calendar({ version: "v3", auth: buildOAuthClient(auth.accessToken) });

  const eventIds: string[] = [];
  const taskEventMap: Record<string, string> = {};
  const conflicts: ConflictReport[] = [];
  const errors: string[] = [];
  let lastActiveAI: ActiveAI | null = null;

  // Cache busy blocks per local-day to avoid refetching for tasks on the same day.
  const busyCache = new Map<string, BusyBlock[]>();

  for (const task of tasks) {
    const startTime = new Date(task.datetime);
    const endTime = new Date(startTime.getTime() + 60 * 60 * 1000); // +1h

    // ── 1. Fetch busy blocks for that day (cached) ──
    const key = dayKey(startTime);
    let dayBusy = busyCache.get(key);
    if (!dayBusy) {
      dayBusy = await fetchDayBusyBlocks(calendar, startTime);
      busyCache.set(key, dayBusy);
    }

    // ── 2. Find first overlapping block ──
    const conflict = dayBusy.find((b) => overlaps(startTime, endTime, b.start, b.end));

    let action: ConflictReport["action"] = "inserted_no_conflict";
    let verdict: ConcurrencyVerdict | null = null;

    if (conflict) {
      const concur = await askLLMCanRunConcurrently(
        { title: task.title, start: startTime.toISOString(), end: endTime.toISOString() },
        conflict
      );
      verdict = concur.verdict;
      if (concur.activeAI) lastActiveAI = concur.activeAI;

      if (!verdict.canRunConcurrently) {
        // Skip insertion — caller must confirm a reschedule via the modal.
        const suggestedTime = suggestNextSlot(conflict.end, dayBusy);
        conflicts.push({
          taskId: task.id,
          taskTitle: task.title,
          conflictingEvent: conflict,
          verdict,
          action: "skipped_needs_reschedule",
          suggestedTime,
        });
        continue;
      }

      action = "inserted_concurrently";
    }

    // ── 3. Insert event ──
    try {
      const descriptionParts = [`Urgency: ${task.urgency}`, "Added via VoicePlan"];
      if (action === "inserted_concurrently" && verdict) {
        descriptionParts.push(
          `⚡ Concurrent with "${conflict!.title}" — ${verdict.reasoning}`
        );
      }

      const result = await calendar.events.insert({
        calendarId: "primary",
        requestBody: {
          summary: task.title,
          description: descriptionParts.join(" | "),
          start: { dateTime: startTime.toISOString(), timeZone: timezone },
          end: { dateTime: endTime.toISOString(), timeZone: timezone },
        },
      });

      if (result.data.id) {
        eventIds.push(result.data.id);
        taskEventMap[task.id] = result.data.id;

        if (action === "inserted_concurrently" && verdict && conflict) {
          conflicts.push({
            taskId: task.id,
            taskTitle: task.title,
            conflictingEvent: conflict,
            verdict,
            action,
          });
          // Make sure the new event shows up in the cache for subsequent
          // same-day tasks in this batch.
          dayBusy.push({
            title: task.title,
            start: startTime.toISOString(),
            end: endTime.toISOString(),
          });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[VoicePlan] Failed to insert event for task "${task.title}":`, msg);
      errors.push(task.title);
    }
  }

  if (errors.length > 0 && eventIds.length === 0 && conflicts.length === 0) {
    return Response.json(
      { error: `All ${errors.length} event(s) failed to insert. Check server logs.` } satisfies SyncErrorResponse,
      { status: 502 }
    );
  }

  const response: SyncSuccessResponse = {
    synced: eventIds.length,
    eventIds,
    taskEventMap,
    conflicts,
    activeAI: lastActiveAI,
  };
  return Response.json(response);
}

// ─── PATCH — update a single existing event ───────────────────────────────────

interface PatchRequestBody {
  eventId: string;
  title: string;
  datetime: string;
  timezone?: string;
}

interface PatchSuccessResponse {
  updated: boolean;
}

export async function PATCH(request: NextRequest): Promise<Response> {
  const auth = await requireSession();
  if (auth instanceof Response) return auth;

  let body: PatchRequestBody;
  try {
    body = (await request.json()) as PatchRequestBody;
  } catch {
    return Response.json({ error: "Invalid JSON body." } satisfies SyncErrorResponse, { status: 400 });
  }

  const { eventId, title, datetime, timezone = "Asia/Jerusalem" } = body;

  if (!eventId || !title || !datetime) {
    return Response.json(
      { error: "Request body must contain 'eventId', 'title', and 'datetime'." } satisfies SyncErrorResponse,
      { status: 400 }
    );
  }

  const startTime = new Date(datetime);
  const endTime = new Date(startTime.getTime() + 60 * 60 * 1000);

  const calendar = google.calendar({ version: "v3", auth: buildOAuthClient(auth.accessToken) });

  try {
    await calendar.events.patch({
      calendarId: "primary",
      eventId,
      requestBody: {
        summary: title,
        start: { dateTime: startTime.toISOString(), timeZone: timezone },
        end: { dateTime: endTime.toISOString(), timeZone: timezone },
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[VoicePlan] Failed to patch event "${eventId}":`, msg);
    return Response.json(
      { error: `Failed to update calendar event: ${msg}` } satisfies SyncErrorResponse,
      { status: 502 }
    );
  }

  const response: PatchSuccessResponse = { updated: true };
  return Response.json(response);
}
