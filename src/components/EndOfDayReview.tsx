"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CalendarClock,
  Loader2,
  ArrowRight,
  CalendarDays,
  Calendar,
  Check,
  Square,
  Sun,
  AlertCircle,
  Moon,
} from "lucide-react";
import { useSession } from "next-auth/react";
import { useTaskStore, type Task } from "@/store/useTaskStore";
import type { CalendarEvent } from "@/types/calendar";

type ReviewItem =
  | { kind: "task"; task: Task }
  | { kind: "event"; event: CalendarEvent };

function itemKey(it: ReviewItem): string {
  return it.kind === "task" ? `t:${it.task.id}` : `e:${it.event.id}`;
}

function itemTitle(it: ReviewItem): string {
  return it.kind === "task" ? it.task.title : it.event.title;
}

function itemTime(it: ReviewItem): string {
  const iso = it.kind === "task" ? it.task.datetime : it.event.start;
  try {
    return new Date(iso).toLocaleTimeString("he-IL", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function nextMorningAt(base: Date, daysAhead: number, hour = 9): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, 0, 0, 0);
  return d;
}

interface EndOfDayReviewProps {
  onClose: () => void;
  onToast: (msg: string) => void;
}

export default function EndOfDayReview({
  onClose,
  onToast,
}: EndOfDayReviewProps) {
  const { data: session } = useSession();
  const tasks = useTaskStore((s) => s.tasks);
  const updateTask = useTaskStore((s) => s.updateTask);

  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [customDate, setCustomDate] = useState<string>("");
  const [moving, setMoving] = useState(false);

  // Today's pending tasks (still not synced or completed) — these are the
  // local drafts the user never followed through on.
  const todaysPendingTasks = tasks.filter((t) => {
    if (t.status !== "pending") return false;
    const d = new Date(t.datetime);
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  });

  const fetchEvents = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      const start = new Date();
      const end = new Date();
      end.setHours(23, 59, 59, 999);

      const res = await fetch(
        `/api/calendar/events?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`,
        { cache: "no-store" }
      );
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
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void fetchEvents();
  }, [fetchEvents]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  const items: ReviewItem[] = [
    ...todaysPendingTasks.map((t) => ({ kind: "task" as const, task: t })),
    ...events.map((e) => ({ kind: "event" as const, event: e })),
  ];

  const toggleSelect = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectAll = () => {
    if (selected.size === items.length) setSelected(new Set());
    else setSelected(new Set(items.map(itemKey)));
  };

  const moveSelected = async (target: Date) => {
    if (selected.size === 0) {
      onToast("בחר לפחות פריט אחד");
      return;
    }
    setMoving(true);
    let moved = 0;
    try {
      for (const key of selected) {
        const item = items.find((i) => itemKey(i) === key);
        if (!item) continue;

        const newStartIso = target.toISOString();

        if (item.kind === "task") {
          updateTask(item.task.id, { datetime: newStartIso });
          moved += 1;
          continue;
        }

        // Move event on Google Calendar via PATCH /api/calendar/events
        const res = await fetch("/api/calendar/events", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eventId: item.event.id,
            newStart: newStartIso,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }),
        });
        if (res.ok) moved += 1;
      }
      onToast(`הועברו ${moved} מתוך ${selected.size} פריטים`);
      setSelected(new Set());
      await fetchEvents();
    } finally {
      setMoving(false);
    }
  };

  const moveSelectedToTomorrow = () => {
    const target = nextMorningAt(new Date(), 1, 9);
    void moveSelected(target);
  };

  const moveSelectedToThisWeek = () => {
    const now = new Date();
    const day = now.getDay(); // 0=Sun
    const daysUntilSat = day === 6 ? 7 : 6 - day;
    const target = nextMorningAt(now, daysUntilSat > 0 ? daysUntilSat : 1, 10);
    void moveSelected(target);
  };

  const moveSelectedCustom = () => {
    if (!customDate) {
      onToast("בחר תאריך מותאם");
      return;
    }
    const d = new Date(customDate);
    d.setHours(9, 0, 0, 0);
    void moveSelected(d);
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/95 backdrop-blur-sm overflow-y-auto"
      style={{ animation: "slideIn 0.25s ease-out" }}
    >
      <div className="w-full max-w-2xl mx-auto px-4 py-6 flex flex-col gap-4">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600/15 border border-indigo-500/30 flex items-center justify-center">
              <Moon size={16} className="text-indigo-300" />
            </div>
            <div>
              <h2 className="text-white text-lg font-bold">סיכום יום</h2>
              <p className="text-slate-500 text-xs">
                מה שעוד לא סגרת היום — דחה או סגור
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
            aria-label="סגור"
          >
            <Square size={14} />
          </button>
        </div>

        {/* Loading / error */}
        {loading && (
          <div className="flex items-center justify-center gap-2 py-6 text-slate-400">
            <Loader2 size={14} className="animate-spin" /> טוען…
          </div>
        )}
        {error && (
          <div className="flex items-start gap-2 p-3 rounded-2xl bg-red-950/30 border border-red-500/20">
            <AlertCircle size={14} className="text-red-400 mt-0.5 flex-shrink-0" />
            <p className="text-red-300 text-xs">{error}</p>
          </div>
        )}

        {/* List */}
        {!loading && items.length === 0 && (
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-8 flex flex-col items-center gap-2 text-center">
            <Sun size={28} className="text-amber-400" />
            <p className="text-slate-200 text-sm font-medium">סיימת את היום!</p>
            <p className="text-slate-500 text-xs">אין משימות פתוחות לסקירה</p>
          </div>
        )}

        {!loading && items.length > 0 && (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className="text-slate-400 text-xs">
                {selected.size > 0
                  ? `${selected.size} פריטים נבחרו`
                  : "סמן פריטים כדי להעביר"}
              </p>
              <button
                onClick={selectAll}
                className="text-indigo-300 text-xs font-medium hover:text-indigo-200 transition-colors"
              >
                {selected.size === items.length ? "נקה בחירה" : "בחר הכל"}
              </button>
            </div>

            <div className="flex flex-col gap-2">
              {items.map((it) => {
                const key = itemKey(it);
                const isSelected = selected.has(key);
                return (
                  <button
                    key={key}
                    onClick={() => toggleSelect(key)}
                    className={`text-right rounded-2xl border p-3 flex items-center gap-3 transition-all ${
                      isSelected
                        ? "border-indigo-500/50 bg-indigo-600/10"
                        : "border-white/10 bg-white/[0.04] hover:bg-white/[0.06]"
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 ${
                        isSelected
                          ? "bg-indigo-600 border-indigo-500"
                          : "border-white/20"
                      }`}
                    >
                      {isSelected && <Check size={12} className="text-white" />}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-white text-sm font-medium">
                        {itemTitle(it)}
                      </p>
                      <p className="text-slate-500 text-[11px] mt-0.5" dir="ltr">
                        {itemTime(it)} ·{" "}
                        {it.kind === "task" ? "טיוטה" : "יומן"}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Bulk actions */}
            <div className="sticky bottom-0 mt-2 pt-3">
              <div className="rounded-3xl border border-white/10 bg-slate-900/95 backdrop-blur p-3 flex flex-col gap-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={moveSelectedToTomorrow}
                    disabled={moving || selected.size === 0}
                    className="flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-indigo-600/30 border border-indigo-500/40 text-indigo-100 text-sm font-semibold hover:bg-indigo-600/40 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ArrowRight size={13} />
                    דחה למחר
                  </button>
                  <button
                    onClick={moveSelectedToThisWeek}
                    disabled={moving || selected.size === 0}
                    className="flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-violet-600/30 border border-violet-500/40 text-violet-100 text-sm font-semibold hover:bg-violet-600/40 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <CalendarDays size={13} />
                    דחה להמשך השבוע
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    value={customDate}
                    onChange={(e) => setCustomDate(e.target.value)}
                    className="flex-1 bg-white/[0.06] border border-white/15 rounded-xl px-3 py-2 text-white text-sm outline-none focus:border-indigo-500/60"
                    dir="ltr"
                  />
                  <button
                    onClick={moveSelectedCustom}
                    disabled={moving || selected.size === 0 || !customDate}
                    className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-white/[0.08] border border-white/15 text-slate-100 text-sm font-medium hover:bg-white/[0.12] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {moving ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Calendar size={13} />
                    )}
                    בחר תאריך
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        <div className="flex justify-center pt-2">
          <div className="flex items-center gap-1.5 text-slate-600 text-[11px]">
            <CalendarClock size={11} />
            <span>{new Date().toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" })}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
