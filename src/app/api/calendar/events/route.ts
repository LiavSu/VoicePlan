import { getServerSession } from "next-auth";
import type { NextRequest } from "next/server";
import { google } from "googleapis";
import { authOptions } from "@/lib/auth";

import type { CalendarEvent } from "@/types/calendar";

interface ErrorResponse {
  error: string;
}

interface SuccessResponse {
  events: CalendarEvent[];
  range: { start: string; end: string };
}

function buildOAuthClient(accessToken: string) {
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
  );
  oauth2Client.setCredentials({ access_token: accessToken });
  return oauth2Client;
}

export async function GET(request: NextRequest): Promise<Response> {
  const session = await getServerSession(authOptions);
  if (!session?.accessToken) {
    return Response.json(
      { error: "Unauthorized — please sign in with Google first." } satisfies ErrorResponse,
      { status: 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const startParam = searchParams.get("start");
  const endParam = searchParams.get("end");

  let start: Date;
  let end: Date;
  try {
    start = startParam ? new Date(startParam) : (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();
    end = endParam ? new Date(endParam) : (() => { const d = new Date(start); d.setHours(23, 59, 59, 999); return d; })();
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new Error("invalid date");
    }
  } catch {
    return Response.json(
      { error: "Invalid 'start' or 'end' query parameter." } satisfies ErrorResponse,
      { status: 400 }
    );
  }

  const calendar = google.calendar({ version: "v3", auth: buildOAuthClient(session.accessToken) });

  try {
    const res = await calendar.events.list({
      calendarId: "primary",
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 100,
    });

    const events: CalendarEvent[] = (res.data.items ?? [])
      .filter((e) => e.start?.dateTime && e.end?.dateTime && e.id)
      .map((e) => ({
        id: e.id!,
        title: e.summary ?? "(ללא כותרת)",
        start: e.start!.dateTime!,
        end: e.end!.dateTime!,
        location: e.location ?? null,
        description: e.description ?? null,
      }));

    const body: SuccessResponse = {
      events,
      range: { start: start.toISOString(), end: end.toISOString() },
    };
    return Response.json(body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[VoicePlan] /api/calendar/events fetch failed:", err);
    return Response.json(
      { error: `Failed to fetch events: ${msg}` } satisfies ErrorResponse,
      { status: 502 }
    );
  }
}

// Reschedule (move) a single event by id to a new datetime — used by the
// End-of-Day Review screen.
interface PatchBody {
  eventId: string;
  newStart: string;
  timezone?: string;
}

export async function PATCH(request: NextRequest): Promise<Response> {
  const session = await getServerSession(authOptions);
  if (!session?.accessToken) {
    return Response.json(
      { error: "Unauthorized." } satisfies ErrorResponse,
      { status: 401 }
    );
  }

  let body: PatchBody;
  try {
    body = (await request.json()) as PatchBody;
  } catch {
    return Response.json({ error: "Invalid JSON body." } satisfies ErrorResponse, { status: 400 });
  }

  const { eventId, newStart, timezone = "Asia/Jerusalem" } = body;
  if (!eventId || !newStart) {
    return Response.json(
      { error: "Body must contain 'eventId' and 'newStart'." } satisfies ErrorResponse,
      { status: 400 }
    );
  }

  const calendar = google.calendar({ version: "v3", auth: buildOAuthClient(session.accessToken) });

  try {
    const existing = await calendar.events.get({ calendarId: "primary", eventId });
    const startDate = new Date(newStart);
    const oldStartIso = existing.data.start?.dateTime;
    const oldEndIso = existing.data.end?.dateTime;
    const durationMs =
      oldStartIso && oldEndIso
        ? new Date(oldEndIso).getTime() - new Date(oldStartIso).getTime()
        : 60 * 60 * 1000;
    const endDate = new Date(startDate.getTime() + durationMs);

    await calendar.events.patch({
      calendarId: "primary",
      eventId,
      requestBody: {
        start: { dateTime: startDate.toISOString(), timeZone: timezone },
        end: { dateTime: endDate.toISOString(), timeZone: timezone },
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[VoicePlan] Failed to move event "${eventId}":`, msg);
    return Response.json(
      { error: `Failed to move event: ${msg}` } satisfies ErrorResponse,
      { status: 502 }
    );
  }

  return Response.json({ moved: true });
}
