"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, X, Loader2, Calendar, Clock } from "lucide-react";
import { useTaskStore } from "@/store/useTaskStore";
import type { ConflictReport } from "@/types/conflict";

interface ConflictModalProps {
  conflicts: ConflictReport[];
  onClose: () => void;
  onResolved: () => void;
  onToast: (msg: string) => void;
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString("he-IL", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export default function ConflictModal({
  conflicts,
  onClose,
  onResolved,
  onToast,
}: ConflictModalProps) {
  const updateTask = useTaskStore((s) => s.updateTask);
  const tasks = useTaskStore((s) => s.tasks);
  const [index, setIndex] = useState(0);
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  if (conflicts.length === 0 || index >= conflicts.length) return null;

  const current = conflicts[index];
  const suggested = current.suggestedTime
    ? formatTime(current.suggestedTime)
    : "—";

  const advance = () => {
    if (index + 1 >= conflicts.length) {
      onResolved();
    } else {
      setIndex(index + 1);
    }
  };

  const handleAccept = async () => {
    if (!current.suggestedTime) {
      onToast("אין זמן חלופי מוצע — בטל ובחר ידנית.");
      return;
    }
    setProcessing(true);
    try {
      // Update local task time, then re-sync just that one task. Use the
      // fresh task from the closure-captured `tasks` array (it still has the
      // pre-update fields, which is what we want to send to the server).
      const original = tasks.find((t) => t.id === current.taskId);
      if (!original) {
        onToast("המשימה לא נמצאה במאגר המקומי.");
        return;
      }

      const updatedReason = `הוזז ל-${suggested} עקב התנגשות עם "${current.conflictingEvent.title}"`;
      updateTask(current.taskId, {
        datetime: current.suggestedTime,
        wasRescheduled: true,
        conflictReason: updatedReason,
      });

      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = await fetch("/api/calendar/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tasks: [
            {
              ...original,
              datetime: current.suggestedTime,
              wasRescheduled: true,
              conflictReason: updatedReason,
            },
          ],
          timezone,
        }),
      });
      const data = (await res.json()) as {
        taskEventMap?: Record<string, string>;
        error?: string;
      };
      if (res.ok && !data.error && data.taskEventMap) {
        const eventId = data.taskEventMap[current.taskId];
        if (eventId) {
          updateTask(current.taskId, {
            googleEventId: eventId,
            status: "synced",
          });
          onToast(`המשימה הועברה ל-${suggested} ונוספה ליומן`);
        }
      } else {
        onToast(`נכשל: ${data.error ?? "שגיאה לא ידועה"}`);
      }
    } finally {
      setProcessing(false);
      advance();
    }
  };

  const handleReject = () => {
    onToast("המשימה נשארה ברשימת הטיוטות");
    advance();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
      dir="rtl"
      style={{ animation: "slideIn 0.2s ease-out" }}
    >
      <div className="w-full max-w-md rounded-3xl border border-amber-500/30 bg-gradient-to-br from-slate-900 via-slate-950 to-amber-950/30 shadow-2xl">
        <div className="p-5 flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                <AlertTriangle className="text-amber-400" size={18} />
              </div>
              <div>
                <h3 className="text-white text-base font-bold">נמצאה התנגשות</h3>
                <p className="text-slate-400 text-[11px] mt-0.5">
                  {conflicts.length > 1
                    ? `${index + 1} מתוך ${conflicts.length} התנגשויות`
                    : "תזמון מחדש נדרש"}
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
              aria-label="סגור"
            >
              <X size={14} />
            </button>
          </div>

          {/* Task description */}
          <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 flex flex-col gap-2">
            <p className="text-slate-300 text-xs">
              המשימה <span className="text-white font-semibold">״{current.taskTitle}״</span>{" "}
              מתנגשת עם
            </p>
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-950/30 border border-red-500/20">
              <Calendar size={13} className="text-red-300" />
              <span className="text-red-200 text-sm font-medium flex-1">
                {current.conflictingEvent.title}
              </span>
              <span className="text-red-300/70 text-[11px]" dir="ltr">
                {formatTime(current.conflictingEvent.start)}–
                {formatTime(current.conflictingEvent.end)}
              </span>
            </div>
            {current.verdict.reasoning && (
              <p className="text-slate-400 text-[11px] leading-relaxed mt-1">
                {current.verdict.reasoning}
              </p>
            )}
          </div>

          {/* Suggested resolution */}
          {current.suggestedTime && (
            <div className="rounded-2xl bg-emerald-950/30 border border-emerald-500/25 p-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center flex-shrink-0">
                <Clock size={14} className="text-emerald-300" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-emerald-200 text-xs">זמן חלופי מוצע</p>
                <p className="text-white text-base font-bold" dir="ltr">
                  {suggested}
                </p>
              </div>
            </div>
          )}

          <p className="text-slate-200 text-sm" dir="rtl">
            {current.suggestedTime
              ? `האם להעביר לשעה החלופית ${suggested}?`
              : "אין זמן חלופי מתאים — סגור ועדכן ידנית."}
          </p>

          {/* Actions */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => void handleAccept()}
              disabled={processing || !current.suggestedTime}
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {processing ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Check size={14} />
              )}
              אשר
            </button>
            <button
              onClick={handleReject}
              disabled={processing}
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-white/[0.06] border border-white/15 text-slate-200 text-sm font-semibold hover:bg-white/[0.1] transition-colors disabled:opacity-50"
            >
              <X size={14} />
              בטל
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
