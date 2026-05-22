"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  CalendarDays,
  CalendarRange,
  AlertCircle,
} from "lucide-react";
import { useSession } from "next-auth/react";
import type { CalendarEvent } from "@/types/calendar";

type View = "day" | "week";

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function endOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

function startOfWeek(d: Date): Date {
  // Hebrew week begins Sunday (day 0).
  const x = startOfDay(d);
  const day = x.getDay();
  x.setDate(x.getDate() - day);
  return x;
}

function endOfWeek(d: Date): Date {
  const start = startOfWeek(d);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  end.setHours(23, 59, 59, 999);
  return end;
}

function formatDayLabel(d: Date): string {
  return d.toLocaleDateString("he-IL", {
    weekday: "long",
    day: "2-digit",
    month: "long",
  });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("he-IL", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function pickEmoji(title: string): string {
  const t = title.toLowerCase();
  if (/(ים|חוף|בריכה)/.test(title)) return "🌊";
  if (/(אימון|כושר|gym)/.test(t)) return "💪";
  if (/(רופא|דנט|בריאות|רפואה|בית חולים)/.test(title)) return "🏥";
  if (/(ארוחה|מסעדה|לאכול|קפה)/.test(title)) return "🍽️";
  if (/(פגישה|meeting|זום|zoom)/.test(t)) return "💼";
  if (/(לימוד|קורס|השתלמות)/.test(title)) return "📚";
  if (/(אמא|אבא|משפחה|חבר)/.test(title)) return "👥";
  return "📌";
}

interface CalendarColumnProps {
  // Bumped by the parent (e.g. after a successful sync) to force a re-fetch
  // even when the view/date didn't change.
  refreshKey?: number;
}

export default function CalendarColumn({ refreshKey }: CalendarColumnProps) {
    const { status } = useSession();
    const [view, setView] = useState<View>("day");
    const [cursor, setCursor] = useState<Date>(() => startOfDay(new Date()));
    const [events, setEvents] = useState<CalendarEvent[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const range = useMemo(() => {
      if (view === "day") {
        return { start: startOfDay(cursor), end: endOfDay(cursor) };
      }
      return { start: startOfWeek(cursor), end: endOfWeek(cursor) };
    }, [view, cursor]);

    const fetchEvents = useCallback(async () => {
      if (status !== "authenticated") return;
      setLoading(true);
      setError(null);
      try {
        const url = `/api/calendar/events?start=${encodeURIComponent(range.start.toISOString())}&end=${encodeURIComponent(range.end.toISOString())}`;
        const res = await fetch(url, { cache: "no-store" });
        const data = (await res.json()) as
          | { events: CalendarEvent[] }
          | { error: string };
        if (!res.ok || "error" in data) {
          setError("error" in data ? data.error : "טעינת אירועים נכשלה.");
          setEvents([]);
        } else {
          setEvents(data.events);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Network error";
        setError(msg);
        setEvents([]);
      } finally {
        setLoading(false);
      }
    }, [range.start, range.end, status]);

    useEffect(() => {
      void fetchEvents();
    }, [fetchEvents, refreshKey]);

    const navigate = (dir: 1 | -1) => {
      const next = new Date(cursor);
      if (view === "day") next.setDate(next.getDate() + dir);
      else next.setDate(next.getDate() + 7 * dir);
      setCursor(startOfDay(next));
    };

    const goToday = () => setCursor(startOfDay(new Date()));

    if (status === "unauthenticated") {
      return (
        <div
          dir="rtl"
          className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-6 flex flex-col items-center justify-center gap-3 text-center min-h-[260px]"
        >
          <CalendarDays size={28} className="text-slate-600" />
          <p className="text-slate-400 text-sm">
            התחבר עם גוגל כדי לראות את היומן שלך
          </p>
        </div>
      );
    }

    return (
      <div
        dir="rtl"
        className="rounded-3xl border border-white/10 bg-gradient-to-br from-slate-900 via-slate-900/70 to-indigo-950/30 flex flex-col gap-3 p-4"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              onClick={() => navigate(-1)}
              className="p-2 rounded-xl bg-white/[0.04] border border-white/10 text-slate-300 hover:bg-white/[0.08] transition-colors"
              aria-label="הקודם"
            >
              <ChevronRight size={14} />
            </button>
            <button
              onClick={() => navigate(1)}
              className="p-2 rounded-xl bg-white/[0.04] border border-white/10 text-slate-300 hover:bg-white/[0.08] transition-colors"
              aria-label="הבא"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              onClick={goToday}
              className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/10 text-slate-300 text-xs font-medium hover:bg-white/[0.08] transition-colors"
            >
              היום
            </button>
          </div>

          <div className="flex-1 text-center">
            <p className="text-white text-sm font-semibold">
              {view === "day"
                ? formatDayLabel(cursor)
                : `${formatDayLabel(range.start)} – ${formatDayLabel(range.end)}`}
            </p>
            <p className="text-slate-500 text-[11px] mt-0.5">
              {loading ? "טוען…" : `${events.length} אירועים`}
            </p>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => setView(view === "day" ? "week" : "day")}
              className="p-2 rounded-xl bg-white/[0.04] border border-white/10 text-slate-300 hover:bg-white/[0.08] transition-colors"
              aria-label="החלף תצוגה"
              title={view === "day" ? "תצוגת שבוע" : "תצוגת יום"}
            >
              {view === "day" ? (
                <CalendarRange size={14} />
              ) : (
                <CalendarDays size={14} />
              )}
            </button>
            <button
              onClick={() => void fetchEvents()}
              disabled={loading}
              className="p-2 rounded-xl bg-white/[0.04] border border-white/10 text-slate-300 hover:bg-white/[0.08] transition-colors disabled:opacity-50"
              aria-label="רענן"
            >
              {loading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <RefreshCw size={14} />
              )}
            </button>
          </div>
        </div>

        {/* Body */}
        {error && (
          <div className="flex items-start gap-2 p-3 rounded-2xl bg-red-950/30 border border-red-500/20">
            <AlertCircle size={13} className="text-red-400 mt-0.5 flex-shrink-0" />
            <p className="text-red-300 text-xs">{error}</p>
          </div>
        )}

        {view === "day" ? (
          <DayTimeline events={events} />
        ) : (
          <WeekGrid events={events} weekStart={range.start} />
        )}
      </div>
  );
}

function DayTimeline({ events }: { events: CalendarEvent[] }) {
  if (events.length === 0) {
    return (
      <div className="py-10 flex flex-col items-center gap-2 text-slate-500">
        <CalendarDays size={26} className="text-slate-700" />
        <p className="text-sm">אין אירועים ליום זה</p>
      </div>
    );
  }
  return (
    <ol className="flex flex-col gap-2">
      {events.map((e) => (
        <li
          key={e.id}
          className="relative pl-3 rounded-2xl bg-white/[0.04] border border-white/10 p-3 flex items-start gap-3"
          style={{ animation: "slideIn 0.3s ease-out" }}
        >
          <span className="text-2xl flex-shrink-0">{pickEmoji(e.title)}</span>
          <div className="flex-1 min-w-0">
            <p className="text-white text-sm font-semibold leading-snug">
              {e.title}
            </p>
            <p className="text-slate-400 text-[11px] mt-1" dir="ltr">
              ⏰ {formatTime(e.start)} - {formatTime(e.end)}
            </p>
            {e.location && (
              <p className="text-slate-500 text-[11px] mt-0.5 truncate">
                📍 {e.location}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function WeekGrid({
  events,
  weekStart,
}: {
  events: CalendarEvent[];
  weekStart: Date;
}) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  });

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const e of events) {
      const key = startOfDay(new Date(e.start)).toDateString();
      const list = map.get(key) ?? [];
      list.push(e);
      map.set(key, list);
    }
    return map;
  }, [events]);

  return (
    <div className="grid grid-cols-7 gap-1.5">
      {days.map((d) => {
        const dayEvents = byDay.get(d.toDateString()) ?? [];
        const isToday = startOfDay(new Date()).toDateString() === d.toDateString();
        return (
          <div
            key={d.toISOString()}
            className={`min-h-[88px] rounded-xl border p-1.5 flex flex-col gap-0.5 ${
              isToday
                ? "border-indigo-500/40 bg-indigo-600/10"
                : "border-white/[0.08] bg-white/[0.02]"
            }`}
          >
            <div className="text-center">
              <p className={`text-[10px] font-medium ${isToday ? "text-indigo-300" : "text-slate-500"}`}>
                {d.toLocaleDateString("he-IL", { weekday: "narrow" })}
              </p>
              <p className={`text-xs font-bold ${isToday ? "text-white" : "text-slate-300"}`}>
                {d.getDate()}
              </p>
            </div>
            <div className="flex flex-col gap-0.5 overflow-hidden">
              {dayEvents.slice(0, 3).map((e) => (
                <div
                  key={e.id}
                  title={`${e.title} · ${formatTime(e.start)}`}
                  className="text-[9px] truncate px-1 py-0.5 rounded bg-indigo-600/20 text-indigo-200 border border-indigo-500/20"
                >
                  {formatTime(e.start)} {e.title}
                </div>
              ))}
              {dayEvents.length > 3 && (
                <p className="text-[9px] text-slate-500 text-center">
                  +{dayEvents.length - 3}
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
