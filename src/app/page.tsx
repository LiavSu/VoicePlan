"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Calendar,
  LogIn,
  LogOut,
  Loader2,
  Moon,
  Sparkles,
} from "lucide-react";
import dynamic from "next/dynamic";
import { signIn, signOut, useSession } from "next-auth/react";
import type { ActiveAI } from "@/lib/llmGateway";
import type { ConflictReport } from "@/types/conflict";
import VoiceRecorder from "@/components/VoiceRecorder";
import DraftsColumn from "@/components/DraftsColumn";
import AIBadge from "@/components/AIBadge";

const DailyBriefing = dynamic(() => import("@/components/DailyBriefing"), {
  ssr: false,
});
const CalendarColumn = dynamic(() => import("@/components/CalendarColumn"), {
  ssr: false,
});
const ConflictModal = dynamic(() => import("@/components/ConflictModal"), {
  ssr: false,
});
const EndOfDayReview = dynamic(() => import("@/components/EndOfDayReview"), {
  ssr: false,
});

// ─── Toast ───────────────────────────────────────────────────────────────────

function Toast({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  useEffect(() => {
    const t = setTimeout(onDismiss, 3500);
    return () => clearTimeout(t);
  }, [onDismiss]);

  return (
    <div
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-indigo-600 text-white text-sm font-medium shadow-xl shadow-indigo-900/50 border border-indigo-500/40"
      style={{ animation: "slideIn 0.3s ease-out" }}
      dir="rtl"
    >
      <Sparkles size={15} className="text-indigo-200 flex-shrink-0" />
      {message}
    </div>
  );
}

// ─── AuthBadge ───────────────────────────────────────────────────────────────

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
        <LogOut
          size={12}
          className="text-slate-500 group-hover:text-slate-300 transition-colors"
        />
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

// ─── Main ────────────────────────────────────────────────────────────────────

export default function VoicePlan() {
  const { data: session } = useSession();

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<ConflictReport[]>([]);
  const [showReview, setShowReview] = useState(false);
  const [activeAI, setActiveAI] = useState<ActiveAI | null>(null);
  const [calendarRefreshKey, setCalendarRefreshKey] = useState(0);

  const showToast = useCallback((msg: string) => setToastMessage(msg), []);

  const handleSyncComplete = useCallback(() => {
    // Bump the key so the calendar + briefing both re-fetch right after sync.
    setCalendarRefreshKey((k) => k + 1);
  }, []);

  const handleConflict = useCallback((c: ConflictReport[]) => {
    setConflicts(c);
  }, []);

  const handleActiveAIChange = useCallback((ai: ActiveAI) => {
    setActiveAI(ai);
  }, []);

  return (
    <div className="min-h-screen bg-slate-950 p-4 lg:p-6">
      <div className="mx-auto w-full max-w-6xl flex flex-col gap-5">
        {/* Header */}
        <div className="flex items-center justify-between pt-1">
          <div>
            <h1 className="text-white text-2xl font-bold tracking-tight">
              Voice<span className="text-indigo-400">Plan</span>{" "}
              <span className="text-slate-600 text-xs font-medium align-middle">
                v3.0
              </span>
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
              {activeAI && <AIBadge ai={activeAI} size="xs" />}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {session && (
              <button
                onClick={() => setShowReview(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/10 text-slate-300 text-xs font-medium hover:bg-white/[0.08] transition-colors"
                title="סקירת סוף יום"
              >
                <Moon size={13} />
                סיכום יום
              </button>
            )}
            <AuthBadge />
            <div className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center">
              <Calendar className="text-indigo-400" size={16} />
            </div>
          </div>
        </div>

        {/* Daily briefing */}
        <DailyBriefing
          refreshKey={calendarRefreshKey}
          onActiveAIChange={handleActiveAIChange}
        />

        {/* Dashboard — left: drafts/voice. right: calendar timeline. */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-5">
          {/* LEFT column */}
          <div className="flex flex-col gap-4">
            <VoiceRecorder
              onTasksExtracted={(count, ai) => {
                showToast(`חולצו ${count} משימות`);
                setActiveAI(ai);
              }}
              onActiveAIChange={handleActiveAIChange}
            />
            <DraftsColumn
              onToast={showToast}
              onSyncComplete={handleSyncComplete}
              onConflict={handleConflict}
              onActiveAIChange={handleActiveAIChange}
              activeAI={activeAI}
            />
          </div>

          {/* RIGHT column */}
          <div>
            <CalendarColumn refreshKey={calendarRefreshKey} />
          </div>
        </div>

        <div className="pb-4 flex justify-center">
          <button
            onClick={() => {
              if (typeof window === "undefined") return;
              localStorage.removeItem("voiceplan-tasks");
              window.location.reload();
            }}
            className="text-slate-700 hover:text-slate-500 text-xs transition-colors"
          >
            Reset task store
          </button>
        </div>
      </div>

      {conflicts.length > 0 && (
        <ConflictModal
          conflicts={conflicts}
          onClose={() => setConflicts([])}
          onResolved={() => {
            setConflicts([]);
            handleSyncComplete();
          }}
          onToast={showToast}
        />
      )}

      {showReview && (
        <EndOfDayReview
          onClose={() => setShowReview(false)}
          onToast={showToast}
        />
      )}

      {toastMessage && (
        <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />
      )}
    </div>
  );
}
