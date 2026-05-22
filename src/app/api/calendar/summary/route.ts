import { getServerSession } from "next-auth";
import { google } from "googleapis";
import { authOptions } from "@/lib/auth";
import { runWithFallback, LLMGatewayError, type ActiveAI } from "@/lib/llmGateway";

// ─── Types ───────────────────────────────────────────────────────────────────

interface SummaryErrorResponse {
  error: string;
}

interface CalendarEvent {
  title: string;
  start: string; // ISO with offset
  end: string;   // ISO with offset
  location: string | null;
  description: string | null;
}

interface SummarySuccessResponse {
  markdown: string;
  eventCount: number;
  events: CalendarEvent[];
  activeAI: ActiveAI;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function buildOAuthClient(accessToken: string) {
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
  );
  oauth2Client.setCredentials({ access_token: accessToken });
  return oauth2Client;
}

async function fetchTodaysEvents(accessToken: string): Promise<CalendarEvent[]> {
  const calendar = google.calendar({
    version: "v3",
    auth: buildOAuthClient(accessToken),
  });

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);

  const res = await calendar.events.list({
    calendarId: "primary",
    timeMin: startOfDay.toISOString(),
    timeMax: endOfDay.toISOString(),
    singleEvents: true,
    orderBy: "startTime",
    maxResults: 50,
  });

  return (res.data.items ?? [])
    .filter((e) => e.start?.dateTime && e.end?.dateTime)
    .map((e) => ({
      title: e.summary ?? "(ללא כותרת)",
      start: e.start!.dateTime!,
      end: e.end!.dateTime!,
      location: e.location ?? null,
      description: e.description ?? null,
    }));
}

// ─── Prompt builder ──────────────────────────────────────────────────────────

const STYLE_EXAMPLE_EMPTY = `# 📅 סיכום יומי - לו"ז להיום

שלום! 👋

היום שלך פנוי לחלוטין — אין אירועים מתוכננים ביומן.

## 💡 המלצות ליום פנוי:
✅ זמן מצוין לטפל במשימות שנדחו
✅ הזדמנות לתכנון השבוע הקרוב
✅ אפשר להקדיש זמן ללמידה או לפרויקט אישי
✅ פעילות גופנית או הליכה רגועה

תהנה מהיום! ☀️`;

const STYLE_EXAMPLE_WITH_EVENTS = `# 📅 לוח הזמנים שלך להיום

## 🌊 נסיעה לים
⏰ 09:00 - 10:00

## 💼 פגישת צוות
⏰ 11:30 - 12:30

---
### ✨ סיכום היום
היום שלך מאוזן בין פעילות מהנה לעבודה. התחלה רגועה בים ואחר כך כניסה למוד עבודה.

💡 טיפ: וודא שיש לך מים, מגבת ושמשייה לים — ושעת מנוחה קצרה לפני הפגישה.`;

function buildPrompt(events: CalendarEvent[], nowIso: string): string {
  return `אתה עוזר אישי שכותב סיכום יומי בעברית למשתמש בסגנון הודעה חמה בטלגרם.
שעת ההפעלה הנוכחית (ISO 8601 עם אזור זמן): ${nowIso}

אירועי היום מהיומן של המשתמש (מערך JSON, ייתכן ריק):
${JSON.stringify(events, null, 2)}

חוקים:
1. כתוב בעברית בלבד, במשפטים קצרים וחמים, עם אימוג'ים רלוונטיים.
2. השתמש בפורמט Markdown: כותרות # ו-##, מפרידים ---, רשימות עם ✅, ובולטים עם אימוג'ים.
3. אל תוסיף עטיפת קוד (\`\`\`) ואל תכתוב הקדמה — החזר את ה-Markdown הסופי בלבד.
4. אם אין אירועים: התחל ב-"# 📅 סיכום יומי - לו"ז להיום", הוסף ברכה, הכרזה שהיום פנוי, ואחריה "## 💡 המלצות ליום פנוי:" עם 3-5 הצעות שמתחילות ב-✅.
5. אם יש אירועים: התחל ב-"# 📅 לוח הזמנים שלך להיום". לכל אירוע צור כותרת "## <אימוג'י מתאים> <שם האירוע>" ושורה "⏰ HH:MM - HH:MM" (שעת התחלה וסיום בפורמט מקומי 24 שעות). אחרי כל האירועים הוסף "---" ואז "### ✨ סיכום היום" עם פסקה קצרה ולסיום שורת "💡 טיפ:" עם המלצה מעשית אחת.
6. בחר אימוג'י שמתאים לתוכן (🌊 לים, 💼 לפגישת עבודה, 🏥 לרופא, 🍽️ לארוחה, 📚 ללמידה, 💪 לאימון, וכו').
7. שמור על חום אנושי — אתה מדבר עם חבר, לא רובוט.

דוגמה לסגנון כשאין אירועים (חקה את הפורמט המדויק, לא את התוכן):
${STYLE_EXAMPLE_EMPTY}

דוגמה לסגנון כשיש אירועים:
${STYLE_EXAMPLE_WITH_EVENTS}

החזר עכשיו את הסיכום הסופי במרקדאון בלבד.`;
}

// ─── GET handler ─────────────────────────────────────────────────────────────

export async function GET(): Promise<Response> {
  const session = await getServerSession(authOptions);
  if (!session) {
    return Response.json(
      { error: "Unauthorized — please sign in with Google first." } satisfies SummaryErrorResponse,
      { status: 401 }
    );
  }
  if (!session.accessToken) {
    return Response.json(
      { error: "No Google access token in session. Please sign out and sign back in." } satisfies SummaryErrorResponse,
      { status: 401 }
    );
  }

  let events: CalendarEvent[];
  try {
    events = await fetchTodaysEvents(session.accessToken);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[VoicePlan] /api/calendar/summary fetch failed:", err);
    return Response.json(
      { error: `Failed to fetch today's events: ${msg}` } satisfies SummaryErrorResponse,
      { status: 502 }
    );
  }

  // Surface which provider keys are present so the failure mode is debuggable
  // from the server logs without leaking secrets.
  console.info(
    `[VoicePlan] /api/calendar/summary env check — GEMINI_API_KEY=${
      process.env.GEMINI_API_KEY ? "present" : "MISSING"
    }, XAI_API_KEY=${process.env.XAI_API_KEY ? "present" : "MISSING"}`
  );

  const prompt = buildPrompt(events, new Date().toString());

  let markdown: string;
  let activeAI: ActiveAI;
  try {
    const result = await runWithFallback({
      systemPrompt:
        "You are a friendly Hebrew personal assistant. Return Markdown only — no code fences, no preamble.",
      userPrompt: prompt,
      responseMimeType: "text/plain",
    });
    markdown = result.text.trim();
    activeAI = result.activeAI;
  } catch (err) {
    // The gateway falls back from Gemini → Grok on ANY error (invalid key,
    // rate limit, network, empty response). If we end up here, BOTH providers
    // failed — surface a clear breakdown of each side so the caller can act.
    if (err instanceof LLMGatewayError) {
      console.error(
        `[VoicePlan] LLM gateway exhausted — Gemini: ${err.geminiError}, Grok: ${err.grokError}`
      );
      return Response.json(
        {
          error: `שני הספקים נכשלו. Gemini: ${err.geminiError}. Grok: ${err.grokError}.`,
        } satisfies SummaryErrorResponse,
        { status: 502 }
      );
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[VoicePlan] /api/calendar/summary LLM gateway failed:", err);
    return Response.json(
      { error: `Summary generation failed: ${msg}` } satisfies SummaryErrorResponse,
      { status: 502 }
    );
  }

  if (!markdown) {
    return Response.json(
      { error: "LLM returned an empty summary." } satisfies SummaryErrorResponse,
      { status: 500 }
    );
  }

  // Strip stray ``` fences if the model wraps anyway.
  markdown = markdown.replace(/^```(?:markdown|md)?\s*/i, "").replace(/```$/, "").trim();

  const body: SummarySuccessResponse = {
    markdown,
    eventCount: events.length,
    events,
    activeAI,
  };
  return Response.json(body);
}
