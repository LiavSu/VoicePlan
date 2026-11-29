# VoicePlan

VoicePlan is a Hebrew voice calendar. You record a free-form voice message ("tomorrow at ten a meeting with the accountant, and remind me to call mom"), and the app transcribes it, breaks it into tasks with a date and time, and adds them to Google Calendar after you approve them.


## What the app does

- **Voice recording and transcription:** The recording is sent to the server and transcribed with ElevenLabs Speech-to-Text (the Scribe model, which supports Hebrew). If processing stalls or fails, the recording is saved and you can try again without re-recording.
- **Task extraction:** A language model turns the transcript into a list of tasks. Each task has a title, date and time, a priority level (low / normal / high), and a flag if no time was specified ("floating task").
- **Accounts for the existing calendar:** Before extraction, the app reads the events already on the calendar. If the requested time conflicts with an existing event, the task is moved to the next free window, with a short Hebrew explanation of why it was moved.
- **Drafts before saving:** Tasks first appear as drafts. Only after you approve them are they written to Google Calendar.
- **Conflict checks at sync time:** If a task conflicts with an event, the language model checks whether both can be done at the same time. If not, a conflict dialog opens and suggests the next free window between 06:00 and 22:00.
- **Daily briefing:** A warm Hebrew summary of the day's events, in Markdown format with emojis, or suggestions for a free day.
- **End-of-day review:** A screen that lets you postpone events that were not completed to another time.
- **AI provider fallback:** Every language-model call goes first to Gemini (gemini-2.5-flash). If it fails for any reason, the app automatically falls back to Grok through the xAI API. The interface shows a badge indicating which provider responded.
- **Sign in with Google:** NextAuth with calendar permission (`calendar.events`) and automatic access-token refresh.

## Tech stack

- Next.js 16 (App Router) and React 19, TypeScript
- Tailwind CSS 4
- NextAuth 4 with Google OAuth
- googleapis (Google Calendar API)
- ElevenLabs Speech-to-Text
- `@google/generative-ai` (Gemini) and `openai` (for calls to xAI's compatible API)
- Zustand (client-side task state, persisted in the browser)
- lucide-react for icons

## Setup and running

Requirements: Node.js, a Google Cloud account with an OAuth Client and the Google Calendar API enabled, and API keys for ElevenLabs and Gemini (an xAI key is optional, for fallback).

```bash
git clone https://github.com/LiavSu/VoicePlan.git
cd VoicePlan
npm install
```

Create a `.env.local` file in the project directory (`.env*` files are gitignored) and set the following variables:

| Variable | Required | Purpose |
|---|---|---|
| `NEXTAUTH_SECRET` | yes | Secret for encrypting the NextAuth session |
| `NEXTAUTH_URL` | in production | The public URL of the app (a standard NextAuth variable) |
| `GOOGLE_CLIENT_ID` | yes | Google OAuth Client ID |
| `GOOGLE_CLIENT_SECRET` | yes | OAuth Client secret |
| `ELEVENLABS_API_KEY` | yes | Transcription of recordings |
| `GEMINI_API_KEY` | yes | Primary language model |
| `XAI_API_KEY` | no | Fallback when Gemini fails |
| `XAI_MODEL` | no | Override for the default xAI model (`grok-4-fast`) |

In Google Cloud Console, add the redirect URI `http://localhost:3000/api/auth/callback/google`.

```bash
npm run dev      # development server at http://localhost:3000
npm run build    # production build
npm start        # run the build
```

Tests (Node test runner, covers the request mechanism and recording timeouts):

```bash
node --test tests/
```

The default time zone for events is `Asia/Jerusalem`.

## Project structure

```
src/
  app/
    page.tsx                     main screen: recording, drafts, calendar, daily briefing
    api/
      auth/[...nextauth]/        sign in with Google
      transcribe/                transcribe the recording (ElevenLabs)
      extract/                   extract tasks from the transcript, accounting for the calendar
      calendar/sync/             add tasks to the calendar and check conflicts (POST), update an event (PATCH)
      calendar/events/           read events and move an event (end-of-day review)
      calendar/summary/          daily briefing in Hebrew
  components/                    VoiceRecorder, DraftsColumn, CalendarColumn, ConflictModal,
                                 DailyBriefing, EndOfDayReview, AIBadge, and more
  lib/
    auth.ts                      NextAuth configuration and Google token refresh
    llmGateway.ts                Gemini with fallback to Grok
    voiceRequest.ts              requests with timeout and filenames based on the recording format
  store/useTaskStore.ts          task state (Zustand)
tests/voice-request.test.mjs
```

## Screenshots

There are currently no screenshots in the repo (`public/` only has the logo). It is recommended to add a `docs/screenshots/` folder with shots of the main screen, the conflict dialog, and the daily briefing, and to link to them here.

## Status

A personal project in active development. The interface is in Hebrew and is adapted for mobile and desktop. All keys are loaded from environment variables, and the repo contains no keys or personal data.
