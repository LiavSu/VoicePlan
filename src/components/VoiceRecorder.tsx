"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Square, Sparkles, Zap, AlertCircle } from "lucide-react";
import { useTaskStore, type Task } from "@/store/useTaskStore";
import { requestJson, recordingFilename, MAX_AUDIO_BYTES } from "@/lib/voiceRequest";
import type { ActiveAI } from "@/lib/llmGateway";

type AppState = "idle" | "recording" | "processing";

interface TranscribeResponse {
  text: string;
  languageCode: string | null;
}

interface ExtractResponse {
  tasks: Task[];
  activeAI: ActiveAI;
}

const PROCESSING_STEPS = [
  "מתמלל את ההקלטה…",
  "מחלץ משימות עם בינה מלאכותית…",
  "שומר ברשימת המשימות…",
];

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

const fmt = (s: number) =>
  `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

interface VoiceRecorderProps {
  onTasksExtracted: (count: number, ai: ActiveAI) => void;
  onActiveAIChange: (ai: ActiveAI) => void;
}

export default function VoiceRecorder({
  onTasksExtracted,
  onActiveAIChange,
}: VoiceRecorderProps) {
  const addTasks = useTaskStore((s) => s.addTasks);
  const [appState, setAppState] = useState<AppState>("idle");
  const [processingStep, setProcessingStep] = useState(0);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pendingAudioRef = useRef<Blob | null>(null);
  const transcriptRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const [canRetry, setCanRetry] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  // ── Recording timer ──
  useEffect(() => {
    if (appState === "recording") {
      setRecordSeconds(0);
      timerRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [appState]);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const transcribeAndExtract = useCallback(
    async (blob: Blob) => {
      if (busyRef.current) return;
      busyRef.current = true;
      pendingAudioRef.current = blob;
      setCanRetry(false);
      setAppState("processing");
      setProcessingStep(transcriptRef.current ? 1 : 0);
      setError(null);

      try {
        if (blob.size > MAX_AUDIO_BYTES) {
          throw new Error("ההקלטה גדולה מדי. יש להקליט הודעה קצרה יותר (עד 4 MB).");
        }
        if (!transcriptRef.current) {
          const form = new FormData();
          form.append("audio", blob, recordingFilename(blob.type));
          const trData = await requestJson<TranscribeResponse>("/api/transcribe", {
            method: "POST", body: form,
          }, 45_000);
          if (!trData.text?.trim()) throw new Error("לא זוהה דיבור — נסה שוב.");
          transcriptRef.current = trData.text;
        }
        setProcessingStep(1);

        // 2) Extract with Gemini → Grok gateway
        const exData = await requestJson<ExtractResponse>("/api/extract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: transcriptRef.current,
            currentDateTime: new Date().toString(),
          }),
        }, 65_000);
        if (!Array.isArray(exData.tasks) || exData.tasks.length === 0) {
          throw new Error("לא זוהו משימות בהקלטה. נסה לתאר משימה ומועד לביצוע.");
        }
        setProcessingStep(2);
        addTasks(exData.tasks);
        pendingAudioRef.current = null;
        transcriptRef.current = null;
        onActiveAIChange(exData.activeAI);
        onTasksExtracted(exData.tasks.length, exData.activeAI);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "שגיאה לא ידועה.";
        console.error("[VoicePlan] transcribe/extract pipeline failed:", err);
        setError(msg);
        setCanRetry(blob.size <= MAX_AUDIO_BYTES);
      } finally {
        busyRef.current = false;
        setAppState("idle");
      }
    },
    [addTasks, onActiveAIChange, onTasksExtracted]
  );

  const handleStart = useCallback(async () => {
    if (appState !== "idle" || busyRef.current) return;
    setError(null);

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("הדפדפן הזה לא תומך בהקלטת אודיו.");
      return;
    }

    busyRef.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "אין הרשאה למיקרופון.";
      busyRef.current = false;
      setError(`גישה למיקרופון נדחתה: ${msg}`);
      return;
    }

    pendingAudioRef.current = null;
    transcriptRef.current = null;
    setCanRetry(false);
    streamRef.current = stream;
    chunksRef.current = [];

    // Prefer webm/opus when available — small files and supported by ElevenLabs.
    const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", ""];
    const mimeType = candidates.find((c) => !c || MediaRecorder.isTypeSupported(c)) ?? "";

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch {
      busyRef.current = false;
      stopStream();
      setError("לא ניתן להתחיל הקלטה בדפדפן הזה. נסה לפתוח ב-Safari או Chrome.");
      return;
    }
    recorderRef.current = recorder;

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, {
        type: recorder.mimeType || "audio/webm",
      });
      stopStream();
      busyRef.current = false;
      if (blob.size > 1024) {
        void transcribeAndExtract(blob);
      } else {
        setError("לא זוהה דיבור — נסה שוב.");
        setAppState("idle");
      }
    };

    recorder.onerror = () => {
      recorder.onstop = null;
      stopStream();
      busyRef.current = false;
      setAppState("idle");
      setError("ההקלטה הופסקה בגלל שגיאת דפדפן. נסה שוב.");
    };
    try {
      recorder.start();
      setAppState("recording");
    } catch {
      stopStream();
      busyRef.current = false;
      setError("לא ניתן להתחיל הקלטה. נסה שוב.");
    }
  }, [appState, stopStream, transcribeAndExtract]);

  const handleStop = useCallback(() => {
    if (appState !== "recording") return;
    recorderRef.current?.stop();
  }, [appState]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopStream();
      if (recorderRef.current && recorderRef.current.state === "recording") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
    };
  }, [stopStream]);

  return (
    <div className="rounded-3xl border border-white/[0.08] bg-white/[0.04] p-6 flex flex-col items-center gap-5">
      {appState === "idle" && (
        <>
          <p className="text-slate-400 text-sm font-medium tracking-wide uppercase text-center">
            לחץ כדי להתחיל
          </p>
          <div className="relative flex items-center justify-center">
            <div className="absolute w-28 h-28 rounded-full bg-indigo-600/20 pulse-ring" />
            <div className="absolute w-28 h-28 rounded-full bg-indigo-600/10 pulse-ring" style={{ animationDelay: "0.5s" }} />
            <button
              onClick={() => void handleStart()}
              className="relative z-10 w-24 h-24 rounded-full bg-gradient-to-br from-indigo-600 to-violet-700 flex items-center justify-center shadow-lg shadow-indigo-900/50 transition-transform active:scale-95 hover:scale-105"
              aria-label="התחל הקלטה"
            >
              <Mic className="text-white" size={36} />
            </button>
          </div>
          <div className="flex items-center gap-1.5 text-slate-500 text-xs">
            <Sparkles className="text-indigo-500" size={12} />
            <span>ElevenLabs · Gemini + Grok</span>
          </div>
          {canRetry && (
            <button
              onClick={() => {
                const audio = pendingAudioRef.current;
                if (audio) void transcribeAndExtract(audio);
              }}
              className="rounded-xl border border-indigo-400/40 px-4 py-2 text-sm text-indigo-200"
            >
              נסה שוב עם ההקלטה הקודמת
            </button>
          )}
          {error && (
            <p
              className="text-red-400 text-xs text-center px-2 flex items-center gap-1.5"
              style={{ animation: "slideIn 0.3s ease-out" }}
              dir="rtl"
            >
              <AlertCircle size={12} /> {error}
            </p>
          )}
        </>
      )}

      {appState === "recording" && (
        <>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-red-400 text-sm font-medium">מקליט</span>
            <span className="text-red-400/60 text-sm font-mono">{fmt(recordSeconds)}</span>
          </div>
          <div className="relative flex items-center justify-center">
            <div className="absolute w-28 h-28 rounded-full bg-red-600/20 pulse-ring" />
            <button className="relative z-10 w-24 h-24 rounded-full bg-gradient-to-br from-red-600 to-rose-700 flex items-center justify-center shadow-lg shadow-red-900/50">
              <Mic className="text-white" size={36} />
            </button>
          </div>
          <Waveform />
          <button
            onClick={handleStop}
            className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/[0.08] border border-white/[0.15] text-white text-sm font-medium transition-all hover:bg-white/[0.12] active:scale-95"
          >
            <Square fill="white" size={14} />
            עצור הקלטה
          </button>
        </>
      )}

      {appState === "processing" && (
        <>
          <p className="text-slate-400 text-sm font-medium tracking-wide uppercase">
            מעבד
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
            dir="rtl"
          >
            {PROCESSING_STEPS[processingStep]}
          </p>
        </>
      )}
    </div>
  );
}
