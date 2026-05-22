import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface Task {
  id: string;
  title: string;
  datetime: string;
  urgency: "low" | "normal" | "high";
  // "pending" — local draft, "synced" — confirmed inserted to Google Calendar,
  // "completed" — manually marked done.
  status: "pending" | "synced" | "completed";
  wasRescheduled?: boolean;
  conflictReason?: string | null;
  googleEventId?: string;
  // true when the user did not specify a time — surfaced separately in the UI.
  floating?: boolean;
}

interface TaskStore {
  tasks: Task[];
  addTask: (task: Task) => void;
  addTasks: (tasks: Task[]) => void;
  updateTask: (id: string, updates: Partial<Omit<Task, "id">>) => void;
  deleteTask: (id: string) => void;
  toggleTaskStatus: (id: string) => void;
}

export const useTaskStore = create<TaskStore>()(
  persist(
    (set) => ({
      tasks: [],
      addTask: (task) =>
        set((state) => {
          // Guard: if this id already exists (e.g. LLM returned a duplicate),
          // replace it with a fresh UUID rather than silently creating a key collision.
          const idExists = state.tasks.some((t) => t.id === task.id);
          const safeTask = idExists ? { ...task, id: crypto.randomUUID() } : task;
          return { tasks: [safeTask, ...state.tasks] };
        }),
      addTasks: (incoming) =>
        set((state) => {
          const existingIds = new Set(state.tasks.map((t) => t.id));
          const safe = incoming.map((t) =>
            existingIds.has(t.id) ? { ...t, id: crypto.randomUUID() } : t
          );
          return { tasks: [...safe, ...state.tasks] };
        }),
      updateTask: (id, updates) =>
        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.id === id ? { ...t, ...updates } : t
          ),
        })),
      deleteTask: (id) =>
        set((state) => ({
          tasks: state.tasks.filter((t) => t.id !== id),
        })),
      toggleTaskStatus: (id) =>
        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.id === id
              ? { ...t, status: t.status === "completed" ? "pending" : "completed" }
              : t
          ),
        })),
    }),
    { name: "voiceplan-tasks" }
  )
);
