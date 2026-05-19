"use client";

import { useState } from "react";
import {
  Pencil,
  CheckCircle,
  Trash2,
  Save,
  X,
  Circle,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { useTaskStore, type Task } from "@/store/useTaskStore";

const urgencyConfig: Record<
  Task["urgency"],
  { label: string; bg: string; text: string; border: string }
> = {
  low: {
    label: "Low",
    bg: "bg-emerald-950",
    text: "text-emerald-400",
    border: "border-emerald-800/50",
  },
  normal: {
    label: "Normal",
    bg: "bg-amber-950",
    text: "text-amber-400",
    border: "border-amber-800/50",
  },
  high: {
    label: "High",
    bg: "bg-red-950",
    text: "text-red-400",
    border: "border-red-800/50",
  },
};

interface EditState {
  title: string;
  datetime: string;
}

interface TaskRowProps {
  task: Task;
  onToast?: (msg: string) => void;
}

function TaskRow({ task, onToast }: TaskRowProps) {
  const { updateTask, deleteTask, toggleTaskStatus } = useTaskStore();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<EditState>({
    title: task.title,
    datetime: task.datetime,
  });

  const u = urgencyConfig[task.urgency];
  const isDone = task.status === "completed";

  const handleSave = async () => {
    if (!draft.title.trim()) return;

    if (task.googleEventId) {
      setSaving(true);
      try {
        const res = await fetch("/api/calendar/sync", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eventId: task.googleEventId,
            title: draft.title.trim(),
            datetime: draft.datetime,
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (res.ok && !data.error) {
          onToast?.("המשימה עודכנה בהצלחה ביומן!");
        }
      } catch {
        // Network error — local update still proceeds
      } finally {
        setSaving(false);
      }
    }

    updateTask(task.id, {
      title: draft.title.trim(),
      datetime: draft.datetime,
    });
    setEditing(false);
  };

  const handleCancel = () => {
    setDraft({ title: task.title, datetime: task.datetime });
    setEditing(false);
  };

  const formatDatetime = (iso: string) => {
    try {
      return new Date(iso).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return iso;
    }
  };

  return (
    <div
      className={`rounded-2xl border border-white/10 bg-white/[0.04] p-4 flex items-start gap-3 transition-all duration-300 ${
        isDone ? "opacity-50" : ""
      }`}
      style={{ animation: "slideIn 0.35s ease-out" }}
    >
      {/* Status toggle */}
      <button
        onClick={() => toggleTaskStatus(task.id)}
        className="mt-0.5 flex-shrink-0 transition-transform hover:scale-110 active:scale-95"
        aria-label={isDone ? "Mark pending" : "Mark done"}
      >
        {isDone ? (
          <CheckCircle size={18} className="text-indigo-400" />
        ) : (
          <Circle size={18} className="text-slate-600 hover:text-slate-400" />
        )}
      </button>

      {/* Content */}
      <div className="flex-1 min-w-0">
        {editing ? (
          <div className="flex flex-col gap-2">
            <input
              className="w-full bg-white/[0.08] border border-white/20 rounded-lg px-3 py-1.5 text-white text-sm outline-none focus:border-indigo-500/60 transition-colors"
              value={draft.title}
              onChange={(e) =>
                setDraft((d) => ({ ...d, title: e.target.value }))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleSave();
                if (e.key === "Escape") handleCancel();
              }}
              autoFocus
            />
            <input
              type="datetime-local"
              className="w-full bg-white/[0.08] border border-white/20 rounded-lg px-3 py-1.5 text-slate-300 text-xs outline-none focus:border-indigo-500/60 transition-colors"
              value={draft.datetime.slice(0, 16)}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  datetime: new Date(e.target.value).toISOString(),
                }))
              }
            />
          </div>
        ) : (
          <>
            <p
              className={`text-white text-sm font-medium leading-snug ${
                isDone ? "line-through" : ""
              }`}
            >
              {task.title}
            </p>
            <p className="text-slate-500 text-xs mt-0.5">
              {formatDatetime(task.datetime)}
            </p>
          </>
        )}
      </div>

      {/* AI-rescheduled warning badge with RTL tooltip */}
      {!editing && task.wasRescheduled && (
        <div className="relative group flex-shrink-0 mt-0.5">
          <AlertTriangle
            size={14}
            className="text-amber-400 cursor-help"
            aria-label="AI rescheduled this task"
          />
          {task.conflictReason && (
            <div
              className="
                absolute bottom-full right-0 mb-2 w-64 p-2.5
                rounded-xl bg-slate-800 border border-amber-500/30 shadow-xl
                opacity-0 pointer-events-none
                group-hover:opacity-100 group-hover:pointer-events-auto
                transition-opacity duration-150 z-50
              "
            >
              <p
                className="text-amber-300 text-xs leading-relaxed"
                dir="rtl"
                lang="he"
              >
                {task.conflictReason}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Urgency badge */}
      {!editing && (
        <span
          className={`text-xs font-medium px-2.5 py-1 rounded-full ${u.bg} ${u.text} border ${u.border} flex-shrink-0`}
        >
          {u.label}
        </span>
      )}

      {/* Actions */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        {editing ? (
          <>
            <button
              onClick={() => void handleSave()}
              disabled={saving}
              className="p-1.5 rounded-lg bg-indigo-600/20 text-indigo-400 hover:bg-indigo-600/30 transition-colors disabled:opacity-50"
              aria-label="Save"
            >
              {saving ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Save size={14} />
              )}
            </button>
            <button
              onClick={handleCancel}
              disabled={saving}
              className="p-1.5 rounded-lg bg-white/[0.06] text-slate-400 hover:bg-white/[0.1] transition-colors disabled:opacity-50"
              aria-label="Cancel"
            >
              <X size={14} />
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => {
                setDraft({ title: task.title, datetime: task.datetime });
                setEditing(true);
              }}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-300 hover:bg-white/[0.06] transition-colors"
              aria-label="Edit task"
            >
              <Pencil size={14} />
            </button>
            <button
              onClick={() => deleteTask(task.id)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-950/40 transition-colors"
              aria-label="Delete task"
            >
              <Trash2 size={14} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

interface TaskManagerProps {
  onToast?: (msg: string) => void;
}

export default function TaskManager({ onToast }: TaskManagerProps) {
  const tasks = useTaskStore((s) => s.tasks);

  if (tasks.length === 0) {
    return (
      <p className="text-slate-600 text-sm text-center py-6">
        No tasks yet — record your first voice note above.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {tasks.map((task) => (
        <TaskRow key={task.id} task={task} onToast={onToast} />
      ))}
    </div>
  );
}
