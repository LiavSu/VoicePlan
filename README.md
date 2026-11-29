# VoicePlan

VoicePlan הוא יומן קולי בעברית. מקליטים הודעה קולית חופשית ("מחר בעשר פגישה עם רואה החשבון, ותזכיר לי להתקשר לאמא"), והאפליקציה מתמללת אותה, מפרקת אותה למשימות עם תאריך ושעה ומכניסה אותן ל־Google Calendar אחרי אישור שלכם.

> README זה נכתב כטיוטה שמחליפה את ה־README הגנרי של create-next-app שנמצא כרגע בריפו.

## מה האפליקציה עושה

- **הקלטה קולית ותמלול:** ההקלטה נשלחת לשרת ומתומללת עם ElevenLabs Speech-to-Text (מודל Scribe, שתומך בעברית). אם העיבוד נתקע או נכשל, ההקלטה נשמרת ואפשר לנסות שוב בלי להקליט מחדש.
- **חילוץ משימות:** מודל שפה הופך את התמלול לרשימת משימות. לכל משימה יש כותרת, תאריך ושעה, רמת דחיפות (low / normal / high) וסימון אם לא צוינה בה שעה ("משימה צפה").
- **התחשבות ביומן הקיים:** לפני החילוץ האפליקציה קוראת את האירועים שכבר ביומן. אם השעה המבוקשת מתנגשת באירוע קיים, המשימה מוזזת לחלון הפנוי הבא, עם הסבר קצר בעברית למה היא הוזזה.
- **טיוטות לפני שמירה:** המשימות מופיעות קודם כטיוטות. רק אחרי אישור הן נכתבות ל־Google Calendar.
- **בדיקת התנגשויות בזמן הסנכרון:** אם משימה מתנגשת באירוע, מודל השפה בודק אם אפשר לעשות את שני הדברים במקביל. אם לא, נפתח חלון התנגשות שמציע את החלון הפנוי הבא בין 06:00 ל־22:00.
- **סיכום יומי:** סיכום חם בעברית של אירועי היום, בפורמט Markdown עם אימוג'ים, או הצעות ליום פנוי.
- **סקירת סוף יום:** מסך שמאפשר לדחות אירועים שלא בוצעו למועד אחר.
- **גיבוי בין ספקי AI:** כל קריאה למודל שפה הולכת קודם ל־Gemini (gemini-2.5-flash). אם היא נכשלת מכל סיבה, האפליקציה עוברת אוטומטית ל־Grok דרך ה־API של xAI. בממשק מופיע תג שמראה איזה ספק ענה.
- **התחברות עם Google:** NextAuth עם הרשאה ליומן (`calendar.events`) ורענון אוטומטי של טוקן הגישה.

## טכנולוגיות

- Next.js 16 (App Router) ו־React 19, TypeScript
- Tailwind CSS 4
- NextAuth 4 עם Google OAuth
- googleapis (Google Calendar API)
- ElevenLabs Speech-to-Text
- `@google/generative-ai` (Gemini) ו־`openai` (לקריאה ל־API התואם של xAI)
- Zustand (מצב המשימות בצד הלקוח, נשמר בדפדפן)
- lucide-react לאייקונים

## התקנה והרצה

דרישות: Node.js, חשבון Google Cloud עם OAuth Client ו־Google Calendar API מופעל, ומפתחות API ל־ElevenLabs ול־Gemini (מפתח xAI הוא אופציונלי, לגיבוי).

```bash
git clone https://github.com/LiavSu/VoicePlan.git
cd VoicePlan
npm install
```

צרו קובץ `.env.local` בתיקיית הפרויקט (קבצי `.env*` מוחרגים מגיט) והגדירו בו את המשתנים הבאים:

| משתנה | חובה | תפקיד |
|---|---|---|
| `NEXTAUTH_SECRET` | כן | סוד להצפנת הסשן של NextAuth |
| `NEXTAUTH_URL` | בפרודקשן | הכתובת הציבורית של האפליקציה (משתנה סטנדרטי של NextAuth) |
| `GOOGLE_CLIENT_ID` | כן | מזהה OAuth Client של Google |
| `GOOGLE_CLIENT_SECRET` | כן | הסוד של OAuth Client |
| `ELEVENLABS_API_KEY` | כן | תמלול ההקלטות |
| `GEMINI_API_KEY` | כן | מודל השפה הראשי |
| `XAI_API_KEY` | לא | גיבוי כש־Gemini נכשל |
| `XAI_MODEL` | לא | דריסת מודל ברירת המחדל של xAI (`grok-4-fast`) |

ב־Google Cloud Console הוסיפו את כתובת ההפניה `http://localhost:3000/api/auth/callback/google`.

```bash
npm run dev      # שרת פיתוח בכתובת http://localhost:3000
npm run build    # בנייה לפרודקשן
npm start        # הרצת הבנייה
```

בדיקות (Node test runner, בודק את מנגנון הבקשות וה־timeout של ההקלטות):

```bash
node --test tests/
```

אזור הזמן ברירת המחדל לאירועים הוא `Asia/Jerusalem`.

## מבנה הפרויקט

```
src/
  app/
    page.tsx                     המסך הראשי: הקלטה, טיוטות, יומן, סיכום יומי
    api/
      auth/[...nextauth]/        התחברות עם Google
      transcribe/                תמלול ההקלטה (ElevenLabs)
      extract/                   חילוץ משימות מהתמלול, בהתחשב ביומן
      calendar/sync/             הכנסת משימות ליומן ובדיקת התנגשויות (POST), עדכון אירוע (PATCH)
      calendar/events/           קריאת אירועים והזזת אירוע (סקירת סוף יום)
      calendar/summary/          סיכום יומי בעברית
  components/                    VoiceRecorder, DraftsColumn, CalendarColumn, ConflictModal,
                                 DailyBriefing, EndOfDayReview, AIBadge ועוד
  lib/
    auth.ts                      הגדרות NextAuth ורענון טוקן Google
    llmGateway.ts                Gemini עם גיבוי ל־Grok
    voiceRequest.ts              בקשות עם timeout ושמות קבצים לפי פורמט ההקלטה
  store/useTaskStore.ts          מצב המשימות (Zustand)
tests/voice-request.test.mjs
```

## צילומי מסך

אין כרגע צילומי מסך בריפו (בתיקיית `public/` יש רק את הלוגו). מומלץ להוסיף תיקייה `docs/screenshots/` עם צילום של המסך הראשי, של חלון ההתנגשות ושל הסיכום היומי, ולקשר אליהם כאן.

## סטטוס

פרויקט אישי בפיתוח פעיל. הממשק בעברית ומותאם למובייל ולמחשב. כל המפתחות נטענים ממשתני סביבה, ואין בריפו מפתחות או נתונים אישיים.
