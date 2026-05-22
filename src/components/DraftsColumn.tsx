"use client";

import { useState } from "react";
import {
  Trash2,
  AlertTriangle,
  CalendarCheck,
  Loader2,
  Clock,
  Sunset,
  LogIn,
  Cloud,
  Pencil,
  Save,
  X,
  Plus,
} from "lucide-react";
import { signIn, useSession } from "next-auth/react";
import { useTaskStore, type Task } from "@/store/useTaskStore";
import type { ActiveAI } from "@/lib/llmGateway";
import AIBadge from "./AIBadge";
import type { ConflictReport } from "@/types/conflict";

const urgencyColor: Record<Task["urgency"], string> = {
  low: "bg-emerald-950 text-emerald-400 border-emerald-800/50",
  normal: "bg-amber-950 text-amber-400 border-amber-800/50",
  high: "bg-red-950 text-red-400 border-red-800/50",
};

function formatLocal(iso: string) {
  try {
    return new Date(iso).toLocaleString("he-IL", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

interface DraftRowProps {
  task: Task;
  onToast: (msg: string) => void;
}

function DraftRow({ task, onToast }: DraftRowProps) {
  const { updateTask, deleteTask } = useTaskStore();
  const [editing, setEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(task.title);
  const [dtDraft, setDtDraft] = useState(task.datetime);
  const u = urgencyColor[task.urgency];

  const shiftHours = (hours: number) => {
    const next = new Date(task.datetime);
    next.setHours(next.getHours() + hours);
    updateTask(task.id, { datetime: next.toISOString(), floating: false });
    onToast(`הוזז ב-${hours > 0 ? "+" : ""}${hours} שעות`);
  };

  const setToEvening = () => {
    const next = new Date(task.datetime);
    next.setHours(20, 0, 0, 0);
    updateTask(task.id, { datetime: next.toISOString(), floating: false });
    onToast("הוגדר לשעה 20:00");
  };

  const saveEdit = () => {
    if (!titleDraft.trim()) return;
    updateTask(task.id, { title: titleDraft.trim(), datetime: dtDraft });
    setEditing(false);
  };

  return (
    <div
      dir="rtl"
      className="rounded-2xl border border-white/10 bg-white/[0.04] p-3 flex flex-col gap-2.5"
      style={{ animation: "slideIn 0.35s ease-out" }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          {editing ? (
            <div className="flex flex-col gap-1.5">
              <input
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveEdit();
                  if (e.key === "Escape") setEditing(false);
                }}
                autoFocus
                className="w-full bg-white/[0.08] border border-white/20 rounded-lg px-2.5 py-1.5 text-white text-sm outline-none focus:border-indigo-500/60"
              />
              <input
                type="datetime-local"
                value={dtDraft.slice(0, 16)}
                onChange={(e) =>
                  setDtDraft(new Date(e.target.value).toISOString())
                }
                className="w-full bg-white/[0.08] border border-white/20 rounded-lg px-2.5 py-1.5 text-slate-300 text-xs outline-none focus:border-indigo-500/60"
                dir="ltr"
              />
            </div>
          ) : (
            <>
              <p className="text-white text-sm font-medium leading-snug">
                {task.title}
              </p>
              <p className="text-slate-500 text-xs mt-0.5 flex items-center gap-1.5" dir="ltr">
                <Clock size={11} />
                {formatLocal(task.datetime)}
              </p>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          {task.wasRescheduled && !editing && (
            <div className="relative group">
              <AlertTriangle size={13} className="text-amber-400" />
              {task.conflictReason && (
                <div className="absolute top-full left-1/2 -translate-x-1/2 mt-1.5 w-56 p-2 rounded-xl bg-slate-800 border border-amber-500/30 shadow-xl opacity-0 pointer-events-none group-hover:opacity-100 transition-opacity z-30">
                  <p className="text-amber-300 text-[11px] leading-relaxed" dir="rtl">
                    {task.conflictReason}
                  </p>
                </div>
              )}
            </div>
          )}
          <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${u}`}>
            {task.urgency}
          </span>
        </div>
      </div>

      {/* Quick actions */}
      <div className="flex flex-wrap items-center gap-1.5">
        {editing ? (
          <>
            <button
              onClick={saveEdit}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600/30 text-indigo-200 text-[11px] font-medium hover:bg-indigo-600/40 transition-colors"
            >
              <Save size={11} /> שמור
            </button>
            <button
              onClick={() => {
                setTitleDraft(task.title);
                setDtDraft(task.datetime);
                setEditing(false);
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] text-slate-400 text-[11px] font-medium hover:bg-white/[0.1] transition-colors"
            >
              <X size={11} /> בטל
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => shiftHours(1)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/10 text-slate-300 text-[11px] hover:bg-white/[0.1] transition-colors"
              title="הוסף שעה"
            >
              <Plus size={10} /> שעה
            </button>
            <button
              onClick={setToEvening}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/10 text-slate-300 text-[11px] hover:bg-white/[0.1] transition-colors"
              title="העבר ל-20:00"
            >
              <Sunset size={10} /> ערב
            </button>
            <button
              onClick={() => setEditing(true)}
              className="flex items-center gap-1 px-2 py-1 rounded-lg text-slate-500 hover:text-slate-300 hover:bg-white/[0.06] transition-colors"
              title="ערוך"
            >
              <Pencil size={11} />
            </button>
            <button
              onClick={() => deleteTask(task.id)}
              className="flex items-center gap-1 px-2 py-1 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-950/30 transition-colors"
              title="מחק"
            >
              <Trash2 size={11} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

interface DraftsColumnProps {
  onToast: (msg: string) => void;
  onSyncComplete: () => void;
  onConflict: (conflicts: ConflictReport[]) => void;
  onActiveAIChange: (ai: ActiveAI) => void;
  activeAI: ActiveAI | null;
}

export default function DraftsColumn({
  onToast,
  onSyncComplete,
  onConflict,
  onActiveAIChange,
  activeAI,
}: DraftsColumnProps) {
  const { data: session } = useSession();
  const tasks = useTaskStore((s) => s.tasks);
  const updateTask = useTaskStore((s) => s.updateTask);
  const [syncing, setSyncing] = useState(false);

  // Tasks that still need a calendar slot (drafts): pending + non-floating.
  const drafts = tasks.filter((t) => t.status === "pending" && !t.floating);
  const floating = tasks.filter((t) => t.status === "pending" && t.floating);

  const handleSync = async () => {
    if (syncing || drafts.length === 0) return;
    setSyncing(true);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = await fetch("/api/calendar/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tasks: drafts, timezone }),
      });
      const data = (await res.json()) as {
        synced?: number;
        taskEventMap?: Record<string, string>;
        conflicts?: ConflictReport[];
        activeAI?: ActiveAI | null;
        error?: string;
      };
      if (!res.ok || data.error) {
        onToast(`סנכרון נכשל: ${data.error ?? "שגיאה לא ידועה"}`);
        return;
      }

      if (data.activeAI) onActiveAIChange(data.activeAI);

      // Flip successfully synced tasks to status="synced" so they leave the
      // drafts list per spec.
      if (data.taskEventMap) {
        Object.entries(data.taskEventMap).forEach(([taskId, eventId]) => {
          updateTask(taskId, { googleEventId: eventId, status: "synced" });
        });
      }

      const syncedCount = data.synced ?? 0;
      if (syncedCount > 0) {
        onToast(`${syncedCount} משימות נוספו ליומן בהצלחה`);
        onSyncComplete();
      }

      const pendingConflicts = (data.conflicts ?? []).filter(
        (c) => c.action === "skipped_needs_reschedule"
      );
      if (pendingConflicts.length > 0) {
        onConflict(pendingConflicts);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      onToast(`סנכרון נכשל: ${msg}`);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between" dir="rtl">
        <div className="flex items-center gap-2">
          <h2 className="text-white text-base font-semibold">טיוטות</h2>
          {drafts.length > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-indigo-600/20 border border-indigo-500/30 text-indigo-300 text-[11px] font-semibold">
              {drafts.length}
            </span>
          )}
        </div>
        <AIBadge ai={activeAI} />
      </div>

      {/* Sync CTA */}
      {session && drafts.length > 0 && (
        <button
          onClick={() => void handleSync()}
          disabled={syncing}
          className="flex items-center justify-center gap-2 w-full py-2.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-sm font-semibold shadow-lg shadow-indigo-900/30 border border-indigo-500/30 hover:opacity-90 active:scale-[0.98] transition-all disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {syncing ? (
            <>
              <Loader2 size={14} className="animate-spin" /> מסנכרן…
            </>
          ) : (
            <>
              <CalendarCheck size={14} /> סנכרן {drafts.length} משימות
            </>
          )}
        </button>
      )}

      {!session && drafts.length > 0 && (
        <button
          onClick={() => void signIn("google")}
          className="flex items-center justify-center gap-2 w-full py-2.5 rounded-2xl bg-white/[0.05] border border-white/10 text-slate-400 text-xs font-medium hover:bg-white/[0.08] transition-colors"
        >
          <LogIn size={12} /> התחבר לגוגל כדי לסנכרן ליומן
        </button>
      )}

      {/* Drafts list */}
      <div className="flex flex-col gap-2">
        {drafts.length === 0 ? (
          <p className="text-slate-600 text-sm text-center py-6" dir="rtl">
            אין טיוטות. הקלט הודעה כדי להתחיל.
          </p>
        ) : (
          drafts.map((task) => (
            <DraftRow key={task.id} task={task} onToast={onToast} />
          ))
        )}
      </div>

      {/* Floating Tasks Bank */}
      {floating.length > 0 && (
        <div className="flex flex-col gap-2 pt-3 border-t border-white/[0.06]" dir="rtl">
          <div className="flex items-center gap-2">
            <Cloud size={13} className="text-slate-400" />
            <h3 className="text-slate-300 text-sm font-semibold">משימות צפות</h3>
            <span className="px-2 py-0.5 rounded-full bg-slate-700/40 border border-slate-600/40 text-slate-300 text-[11px] font-semibold">
              {floating.length}
            </span>
          </div>
          <p className="text-slate-500 text-[11px]">
            משימות ללא שעה ספציפית — קבע זמן או הוסף ליום ספציפי
          </p>
          {floating.map((task) => (
            <DraftRow key={task.id} task={task} onToast={onToast} />
          ))}
        </div>
      )}
    </div>
  );
}
