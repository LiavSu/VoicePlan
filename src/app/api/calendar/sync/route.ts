import { getServerSession } from "next-auth";
import type { NextRequest } from "next/server";
import { google } from "googleapis";
import { authOptions } from "@/lib/auth";
import type { Task } from "@/store/useTaskStore";

// ─── Shared helpers ──────────────────────────────────────────────────────────

interface SyncErrorResponse {
  error: string;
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

// ─── POST — bulk insert tasks ─────────────────────────────────────────────────

interface SyncRequestBody {
  tasks: Task[];
  timezone?: string;
}

interface SyncSuccessResponse {
  synced: number;
  eventIds: string[];
  taskEventMap: Record<string, string>;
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
  const errors: string[] = [];

  for (const task of tasks) {
    const startTime = new Date(task.datetime);
    const endTime = new Date(startTime.getTime() + 60 * 60 * 1000); // +1 hour

    try {
      const result = await calendar.events.insert({
        calendarId: "primary",
        requestBody: {
          summary: task.title,
          description: `Urgency: ${task.urgency} | Added via VoicePlan`,
          start: { dateTime: startTime.toISOString(), timeZone: timezone },
          end: { dateTime: endTime.toISOString(), timeZone: timezone },
        },
      });

      if (result.data.id) {
        eventIds.push(result.data.id);
        taskEventMap[task.id] = result.data.id;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[VoicePlan] Failed to insert event for task "${task.title}":`, msg);
      errors.push(task.title);
    }
  }

  if (errors.length > 0 && eventIds.length === 0) {
    return Response.json(
      { error: `All ${errors.length} event(s) failed to insert. Check server logs.` } satisfies SyncErrorResponse,
      { status: 502 }
    );
  }

  const response: SyncSuccessResponse = { synced: eventIds.length, eventIds, taskEventMap };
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
