"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  Mic,
  Square,
  Calendar,
  ChevronRight,
  Sparkles,
  Zap,
  X,
  LogIn,
  LogOut,
  CalendarCheck,
  Loader2,
} from "lucide-react";
import dynamic from "next/dynamic";
import { signIn, signOut, useSession } from "next-auth/react";
import { useTaskStore, type Task } from "@/store/useTaskStore";

// Lazy-load to avoid SSR hydration mismatch with localStorage-backed Zustand
const TaskManager = dynamic(() => import("@/components/TaskManager"), {
  ssr: false,
  loading: () => (
    <p className="text-slate-600 text-sm text-center py-6">Loading tasks…</p>
  ),
});

// Daily briefing card — needs the client-side session, so render client-only.
const DailyBriefing = dynamic(() => import("@/components/DailyBriefing"), {
  ssr: false,
});

// ─── Types ────────────────────────────────────────────────────────────────────

type AppState = "idle" | "recording" | "processing";

// Web Speech API — not fully typed in lib.dom.d.ts across all browsers
interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
}
interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}
interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}
declare global {
  interface Window {
    SpeechRecognition: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition: new () => SpeechRecognitionInstance;
  }
}

// ─── Static data ──────────────────────────────────────────────────────────────

const PROCESSING_STEPS = [
  "Transcribing audio…",
  "Extracting task with AI…",
  "Saving to your task list…",
];

// ─── Pure sub-components ──────────────────────────────────────────────────────

function WaveBar({ delay, height }: { delay: number; height: number }) {
  return (
    <div
      className="w-1 rounded-full bg-gradient-to-t from-red-600 to-red-400"
      style={{
        height: `${height}px`,
        animation: "wave 0.8s ease-in-out infinite alternate",
        animationDelay: `${delay}ms`,
      }}
    />
  );
}

function Waveform() {
  const bars: { h: number; d: number }[] = [
    { h: 12, d: 0   }, { h: 24, d: 80  }, { h: 36, d: 160 }, { h: 20, d: 240 },
    { h: 32, d: 120 }, { h: 16, d: 200 }, { h: 28, d: 40  }, { h: 40, d: 280 },
    { h: 18, d: 100 }, { h: 30, d: 60  }, { h: 14, d: 220 }, { h: 26, d: 140 },
  ];
  return (
    <div className="flex items-center justify-center gap-1.5 h-12">
      {bars.map((b, i) => (
        <WaveBar key={i} delay={b.d} height={b.h} />
      ))}
    </div>
  );
}

function Toast({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDismiss, 3500);
    return () => clearTimeout(t);
  }, [onDismiss]);

  return (
    <div
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-indigo-600 text-white text-sm font-medium shadow-xl shadow-indigo-900/50 border border-indigo-500/40"
      style={{ animation: "slideIn 0.3s ease-out" }}
    >
      <Sparkles size={15} className="text-indigo-200 flex-shrink-0" />
      {message}
    </div>
  );
}

// ─── AuthBadge ────────────────────────────────────────────────────────────────

function AuthBadge() {
  const { data: session, status } = useSession();

  if (status === "loading") {
    return (
      <div className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center">
        <Loader2 size={14} className="text-slate-500 animate-spin" />
      </div>
    );
  }

  if (session?.user) {
    return (
      <button
        onClick={() => void signOut()}
        title={`Signed in as ${session.user?.email ?? ""} — click to sign out`}
        className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 hover:bg-white/[0.08] transition-colors group"
      >
        {session.user.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={session.user.image}
            alt={session.user.name ?? "avatar"}
            className="w-5 h-5 rounded-full flex-shrink-0"
          />
        ) : (
          <div className="w-5 h-5 rounded-full bg-indigo-600 flex items-center justify-center flex-shrink-0">
            <span className="text-white text-[9px] font-bold">
              {(session.user.name ?? "?")[0].toUpperCase()}
            </span>
          </div>
        )}
        <LogOut size={12} className="text-slate-500 group-hover:text-slate-300 transition-colors" />
      </button>
    );
  }

  return (
    <button
      onClick={() => void signIn("google")}
      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600/20 border border-indigo-500/30 text-indigo-400 text-xs font-medium hover:bg-indigo-600/30 transition-colors"
    >
      <LogIn size={13} />
      Sign in
    </button>
  );
}

// ─── TaskManagerModal ─────────────────────────────────────────────────────────

function TaskManagerModal({
  taskCount,
  onClose,
  onToast,
}: {
  taskCount: number;
  onClose: () => void;
  onToast: (msg: string) => void;
}) {
  const { data: session } = useSession();
  const tasks = useTaskStore((s) => s.tasks);
  const updateTask = useTaskStore((s) => s.updateTask);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  const handleSync = async () => {
    if (syncing || tasks.length === 0) return;
    setSyncing(true);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = await fetch("/api/calendar/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tasks, timezone }),
      });

      const data = (await res.json()) as {
        synced?: number;
        taskEventMap?: Record<string, string>;
        error?: string;
      };

      if (!res.ok || data.error) {
        onToast(`Sync failed: ${data.error ?? "Unknown error"}`);
      } else {
        if (data.taskEventMap) {
          Object.entries(data.taskEventMap).forEach(([taskId, eventId]) => {
            updateTask(taskId, { googleEventId: eventId });
          });
        }
        onToast(`${data.synced ?? tasks.length} task${(data.synced ?? tasks.length) === 1 ? "" : "s"} added to Google Calendar!`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      onToast(`Sync failed: ${msg}`);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/95 backdrop-blur-sm"
      style={{ animation: "slideIn 0.25s ease-out" }}
    >
      <div className="flex-1 overflow-y-auto">
        <div className="w-full max-w-sm mx-auto px-4 py-6 flex flex-col gap-4">

          {/* Modal header */}
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-white text-xl font-bold tracking-tight">
                AI Tasks
              </h2>
              <p className="text-slate-500 text-xs mt-0.5">
                {taskCount === 0
                  ? "Record a voice note to create your first task"
                  : `${taskCount} task${taskCount === 1 ? "" : "s"} extracted from your recordings`}
              </p>
            </div>
            <button
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>

          {/* Google Calendar sync CTA — visible only when authenticated */}
          {session && tasks.length > 0 && (
            <button
              onClick={() => void handleSync()}
              disabled={syncing}
              className="flex items-center justify-center gap-2.5 w-full py-3 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-sm font-semibold shadow-lg shadow-indigo-900/40 border border-indigo-500/30 hover:opacity-90 active:scale-[0.98] transition-all disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {syncing ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  Syncing…
                </>
              ) : (
                <>
                  <CalendarCheck size={15} />
                  Sync {taskCount} task{taskCount === 1 ? "" : "s"} to Google Calendar
                </>
              )}
            </button>
          )}

          {/* Prompt to sign in if not authenticated */}
          {!session && tasks.length > 0 && (
            <button
              onClick={() => void signIn("google")}
              className="flex items-center justify-center gap-2 w-full py-2.5 rounded-2xl bg-white/[0.05] border border-white/10 text-slate-400 text-xs font-medium hover:bg-white/[0.08] transition-colors"
            >
              <LogIn size={13} />
              Sign in with Google to sync to Calendar
            </button>
          )}

          {/* CRUD task list */}
          <TaskManager onToast={onToast} />

        </div>
      </div>
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function VoicePlan() {
  const { data: session } = useSession();
  const addTask = useTaskStore((s) => s.addTask);
  const addTasks = useTaskStore((s) => s.addTasks);
  const llmTaskCount = useTaskStore((s) => s.tasks.length);

  const [appState, setAppState] = useState<AppState>("idle");
  const [processingStep, setProcessingStep] = useState(0);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [transcript, setTranscript] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stepRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const transcriptRef = useRef("");
  // Ref mirror of appState so SpeechRecognition callbacks avoid stale closures
  const appStateRef = useRef<AppState>("idle");
  // Signals that handleStop already captured the transcript and triggered the API call,
  // so the subsequent onend event should not trigger it a second time
  const didTriggerFromStopRef = useRef(false);

  const setAppStateSync = useCallback((s: AppState) => {
    appStateRef.current = s;
    setAppState(s);
  }, []);

  // ── Recording timer ──
  useEffect(() => {
    if (appState === "recording") {
      setRecordSeconds(0);
      timerRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [appState]);

  // ── Processing step animation ──
  useEffect(() => {
    if (appState === "processing") {
      setProcessingStep(0);
      let step = 0;
      stepRef.current = setInterval(() => {
        step += 1;
        if (step < PROCESSING_STEPS.length) {
          setProcessingStep(step);
        } else {
          if (stepRef.current) clearInterval(stepRef.current);
        }
      }, 1400);
    }
    return () => { if (stepRef.current) clearInterval(stepRef.current); };
  }, [appState]);

  // ── LLM extraction ──
  const callExtractAPI = useCallback(
    async (text: string) => {
      setAppStateSync("processing");
      setExtractError(null);

      try {
        const res = await fetch("/api/extract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, currentDateTime: new Date().toString() }),
        });

        const data = (await res.json()) as { tasks: Task[] } | { error: string };

        if (!res.ok || "error" in data) {
          const msg = "error" in data ? data.error : "Extraction failed.";
          setExtractError(msg);
          return;
        }

        addTasks(data.tasks);
        setIsModalOpen(true);
        setToastMessage(`Successfully extracted ${data.tasks.length} tasks!`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Network error. Please retry.";
        console.error("[VoicePlan] /api/extract error:", err);
        setExtractError(msg);
      } finally {
        setAppStateSync("idle");
        setTranscript("");
        transcriptRef.current = "";
      }
    },
    [addTask, addTasks, setAppStateSync]
  );

  // ── SpeechRecognition ──
  const handleMicClick = () => {
    if (appState !== "idle") return;
    setExtractError(null);

    const SR =
      typeof window !== "undefined"
        ? (window.SpeechRecognition ?? window.webkitSpeechRecognition)
        : null;

    if (!SR) {
      setExtractError("Speech recognition is not supported. Please use Chrome or Edge.");
      return;
    }

    const recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "he-IL";

    transcriptRef.current = "";
    didTriggerFromStopRef.current = false;

    recognition.onresult = (e: SpeechRecognitionEvent) => {
      let full = "";
      for (let i = 0; i < e.results.length; i++) {
        full += e.results[i][0].transcript;
      }
      transcriptRef.current = full;
      setTranscript(full);
    };

    recognition.onerror = (e: SpeechRecognitionErrorEvent) => {
      // "aborted" fires when we call stop() intentionally — ignore it
      if (e.error !== "aborted") {
        console.error("[VoicePlan] SpeechRecognition error:", e.error);
        setExtractError(`Microphone error: ${e.error}`);
        setAppStateSync("idle");
      }
    };

    recognition.onend = () => {
      // If handleStop already captured the transcript and fired the API call,
      // this onend is the expected follow-up — do nothing.
      if (didTriggerFromStopRef.current) {
        didTriggerFromStopRef.current = false;
        return;
      }
      // Recognition ended due to a browser silence timeout between sentences.
      // Auto-restart to keep listening through natural pauses in the brain dump.
      if (appStateRef.current === "recording") {
        try {
          recognition.start();
        } catch {
          // Already starting or tab is hidden — ignore
        }
        return;
      }
    };

    recognitionRef.current = recognition;
    recognition.start();
    setAppStateSync("recording");
  };

  const handleStop = () => {
    if (appState !== "recording") return;

    // Capture transcript NOW, before stop() triggers a final onresult that
    // might race with our read. The ref always holds the most recent value.
    const finalText = transcriptRef.current.trim();

    // Mark that we are doing an intentional stop so onend skips its own trigger
    didTriggerFromStopRef.current = true;
    recognitionRef.current?.stop();

    if (finalText) {
      void callExtractAPI(finalText);
    } else {
      setExtractError("No speech detected. Please try again.");
      setAppStateSync("idle");
      didTriggerFromStopRef.current = false;
    }
  };

  const fmt = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  return (
    <div className="min-h-screen bg-slate-950 flex items-start justify-center p-4 pt-6">
      <div className="w-full max-w-sm flex flex-col gap-5">

        {/* Header */}
        <div className="flex items-center justify-between pt-2">
          <div>
            <h1 className="text-white text-2xl font-bold tracking-tight">
              Voice<span className="text-indigo-400">Plan</span>
            </h1>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span
                className={`w-2 h-2 rounded-full flex-shrink-0 ${
                  session ? "bg-emerald-400 animate-pulse" : "bg-slate-600"
                }`}
              />
              <span className="text-slate-500 text-xs">
                {session
                  ? `Connected · ${session.user?.name ?? session.user?.email ?? "Google"}`
                  : "Not connected to Google Calendar"}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <AuthBadge />
            <div className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center">
              <Calendar className="text-indigo-400" size={16} />
            </div>
          </div>
        </div>

        {/* Daily briefing (Hebrew, RTL) */}
        <DailyBriefing />

        {/* Mic panel */}
        <div className="rounded-3xl border border-white/[0.08] bg-white/[0.04] p-6 flex flex-col items-center gap-5">
          {appState === "idle" && (
            <>
              <p className="text-slate-400 text-sm font-medium tracking-wide uppercase text-center">
                Tap to start planning
              </p>
              <div className="relative flex items-center justify-center">
                <div className="absolute w-28 h-28 rounded-full bg-indigo-600/20 pulse-ring" />
                <div className="absolute w-28 h-28 rounded-full bg-indigo-600/10 pulse-ring" style={{ animationDelay: "0.5s" }} />
                <button
                  onClick={handleMicClick}
                  className="relative z-10 w-24 h-24 rounded-full bg-gradient-to-br from-indigo-600 to-violet-700 flex items-center justify-center shadow-lg shadow-indigo-900/50 transition-transform active:scale-95 hover:scale-105"
                >
                  <Mic className="text-white" size={36} />
                </button>
              </div>
              <div className="flex items-center gap-1.5 text-slate-500 text-xs">
                <Sparkles className="text-indigo-500" size={12} />
                <span>AI-powered voice to calendar</span>
              </div>
              {extractError && (
                <p className="text-red-400 text-xs text-center px-2" style={{ animation: "slideIn 0.3s ease-out" }}>
                  {extractError}
                </p>
              )}
            </>
          )}

          {appState === "recording" && (
            <>
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                <span className="text-red-400 text-sm font-medium">Recording</span>
                <span className="text-red-400/60 text-sm font-mono">{fmt(recordSeconds)}</span>
              </div>
              <div className="relative flex items-center justify-center">
                <div className="absolute w-28 h-28 rounded-full bg-red-600/20 pulse-ring" />
                <button className="relative z-10 w-24 h-24 rounded-full bg-gradient-to-br from-red-600 to-rose-700 flex items-center justify-center shadow-lg shadow-red-900/50">
                  <Mic className="text-white" size={36} />
                </button>
              </div>
              <Waveform />
              {transcript && (
                <p className="text-slate-400 text-xs text-center px-2 leading-relaxed max-h-16 overflow-hidden">
                  {transcript}
                </p>
              )}
              <button
                onClick={handleStop}
                className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/[0.08] border border-white/[0.15] text-white text-sm font-medium transition-all hover:bg-white/[0.12] active:scale-95"
              >
                <Square fill="white" size={14} />
                Stop Recording
              </button>
            </>
          )}

          {appState === "processing" && (
            <>
              <p className="text-slate-400 text-sm font-medium tracking-wide uppercase">
                Processing
              </p>
              <div className="relative w-24 h-24 flex items-center justify-center">
                <svg className="spin-slow absolute inset-0 w-full h-full" viewBox="0 0 96 96">
                  <circle cx="48" cy="48" r="44" fill="none" stroke="#312e81" strokeWidth="3" />
                  <circle cx="48" cy="48" r="44" fill="none" stroke="#818cf8" strokeWidth="3" strokeDasharray="66 210" strokeLinecap="round" />
                </svg>
                <div className="w-16 h-16 rounded-full bg-indigo-900/50 flex items-center justify-center">
                  <Zap className="text-indigo-400" size={28} />
                </div>
              </div>
              <p
                key={processingStep}
                className="text-indigo-300 text-sm font-medium text-center"
                style={{ animation: "slideIn 0.3s ease-out" }}
              >
                {PROCESSING_STEPS[processingStep]}
              </p>
            </>
          )}
        </div>

        {/* Task list header */}
        <div className="flex items-center justify-between">
          <h2 className="text-white text-base font-semibold">AI Tasks</h2>
          <button
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-0.5 text-indigo-400 text-xs font-medium hover:text-indigo-300 transition-colors"
          >
            {llmTaskCount > 0 && (
              <span className="mr-1 px-1.5 py-0.5 rounded-full bg-indigo-600/20 text-indigo-400 border border-indigo-500/30 text-xs font-semibold">
                {llmTaskCount}
              </span>
            )}
            View all <ChevronRight size={13} />
          </button>
        </div>

        {/* Dev-only: reset persisted task store */}
        <div className="pb-2 flex justify-center">
          <button
            onClick={() => {
              localStorage.removeItem("voiceplan-tasks");
              window.location.reload();
            }}
            className="text-slate-700 hover:text-slate-500 text-xs transition-colors"
          >
            Reset task store
          </button>
        </div>
      </div>

      {/* Full-screen CRUD modal */}
      {isModalOpen && (
        <TaskManagerModal
          taskCount={llmTaskCount}
          onClose={() => setIsModalOpen(false)}
          onToast={(msg) => setToastMessage(msg)}
        />
      )}

      {/* Auto-dismiss toast */}
      {toastMessage && (
        <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />
      )}
    </div>
  );
}
