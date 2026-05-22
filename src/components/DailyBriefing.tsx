"use client";

import { useEffect, useState, useCallback, useMemo, useRef, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { Loader2, RefreshCw, Sparkles, AlertCircle, Volume2, Square } from "lucide-react";
import type { ActiveAI } from "@/lib/llmGateway";
import AIBadge from "./AIBadge";

interface SummaryResponse {
  markdown: string;
  eventCount: number;
  activeAI: ActiveAI;
}

interface ErrorResponse {
  error: string;
}

// ─── Minimal RTL-friendly markdown renderer ──────────────────────────────────
// Supports the subset Gemini is instructed to emit:
//   # H1   →  big section title
//   ## H2  →  event card title
//   ### H3 →  sub-section header
//   ---    →  divider
//   plain  →  paragraph
// Inline: **bold**.
// Anything starting with an emoji or ✅/⏰/💡 etc. is treated as a list-style line.

type Block =
  | { kind: "h1"; text: string }
  | { kind: "h2"; text: string }
  | { kind: "h3"; text: string }
  | { kind: "hr" }
  | { kind: "p"; text: string };

function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = [];
  const lines = md.split(/\r?\n/);

  let buffer: string[] = [];
  const flushParagraph = () => {
    if (buffer.length === 0) return;
    const text = buffer.join("\n").trim();
    if (text) blocks.push({ kind: "p", text });
    buffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    if (/^---+\s*$/.test(line)) {
      flushParagraph();
      blocks.push({ kind: "hr" });
      continue;
    }

    const h3 = /^###\s+(.*)$/.exec(line);
    if (h3) {
      flushParagraph();
      blocks.push({ kind: "h3", text: h3[1].trim() });
      continue;
    }

    const h2 = /^##\s+(.*)$/.exec(line);
    if (h2) {
      flushParagraph();
      blocks.push({ kind: "h2", text: h2[1].trim() });
      continue;
    }

    const h1 = /^#\s+(.*)$/.exec(line);
    if (h1) {
      flushParagraph();
      blocks.push({ kind: "h1", text: h1[1].trim() });
      continue;
    }

    if (line.trim() === "") {
      flushParagraph();
      continue;
    }

    buffer.push(line);
  }
  flushParagraph();

  return blocks;
}

function renderInline(text: string): ReactNode {
  // Bold via **text**.
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    const boldMatch = /^\*\*([^*]+)\*\*$/.exec(part);
    if (boldMatch) {
      return (
        <strong key={i} className="text-white font-semibold">
          {boldMatch[1]}
        </strong>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case "h1":
      return (
        <h2 className="text-white text-xl font-bold tracking-tight leading-snug">
          {renderInline(block.text)}
        </h2>
      );
    case "h2":
      return (
        <h3 className="text-white text-base font-semibold leading-snug mt-1">
          {renderInline(block.text)}
        </h3>
      );
    case "h3":
      return (
        <h4 className="text-indigo-300 text-sm font-semibold tracking-wide">
          {renderInline(block.text)}
        </h4>
      );
    case "hr":
      return (
        <div className="my-1 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" />
      );
    case "p": {
      // Render each newline as its own line; this keeps Gemini's
      // ⏰ / ✅ / 💡 lines visually distinct without needing real list parsing.
      const lines = block.text.split("\n");
      return (
        <div className="flex flex-col gap-1">
          {lines.map((l, i) => {
            const trimmed = l.trim();
            if (!trimmed) return null;

            // Tip / time / check rows get a softer slate paragraph style.
            const isTime = trimmed.startsWith("⏰");
            const isCheck = trimmed.startsWith("✅");
            const isTip = trimmed.startsWith("💡");

            const tone = isTime
              ? "text-indigo-200 text-sm font-medium"
              : isCheck
                ? "text-emerald-300 text-sm"
                : isTip
                  ? "text-amber-300 text-sm font-medium"
                  : "text-slate-300 text-sm leading-relaxed";

            return (
              <p key={i} className={tone}>
                {renderInline(trimmed)}
              </p>
            );
          })}
        </div>
      );
    }
  }
}

// ─── Component ───────────────────────────────────────────────────────────────

interface DailyBriefingProps {
  // Bumped by the parent after a successful sync to force a re-fetch.
  refreshKey?: number;
  onActiveAIChange?: (ai: ActiveAI) => void;
}

export default function DailyBriefing({ refreshKey, onActiveAIChange }: DailyBriefingProps = {}) {
  const { data: session, status } = useSession();
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeAI, setActiveAI] = useState<ActiveAI | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const fetchSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/calendar/summary", { cache: "no-store" });
      const data = (await res.json()) as SummaryResponse | ErrorResponse;
      if (!res.ok || "error" in data) {
        setError("error" in data ? data.error : "Failed to load briefing.");
        setMarkdown(null);
      } else {
        setMarkdown(data.markdown);
        setActiveAI(data.activeAI);
        onActiveAIChange?.(data.activeAI);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error.";
      setError(msg);
      setMarkdown(null);
    } finally {
      setLoading(false);
    }
  }, [onActiveAIChange]);

  // Strip markdown symbols so TTS reads natural prose, not "hash hash".
  const plainText = useMemo(() => {
    if (!markdown) return "";
    return markdown
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/[*_`~]/g, "")
      .replace(/^-{3,}$/gm, "")
      .replace(/\n{2,}/g, ". ")
      .trim();
  }, [markdown]);

  const handleSpeak = useCallback(() => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    if (!plainText) return;

    const utterance = new SpeechSynthesisUtterance(plainText);
    utterance.lang = "he-IL";
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
    setSpeaking(true);
  }, [plainText, speaking]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    };
  }, []);

  useEffect(() => {
    if (status === "authenticated") {
      void fetchSummary();
    }
  }, [status, fetchSummary, refreshKey]);

  const blocks = useMemo(() => (markdown ? parseMarkdown(markdown) : []), [markdown]);

  // ── Skeleton / states ──
  if (status === "loading") return null;

  if (status === "unauthenticated") {
    return (
      <div className="rounded-3xl border border-white/[0.08] bg-gradient-to-br from-indigo-950/40 via-slate-900/40 to-slate-950/40 p-5 flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-indigo-600/15 border border-indigo-500/25 flex items-center justify-center flex-shrink-0">
          <Sparkles className="text-indigo-400" size={16} />
        </div>
        <div className="min-w-0">
          <p className="text-white text-sm font-medium">Daily briefing</p>
          <p className="text-slate-500 text-xs mt-0.5">
            Sign in with Google to see your AI-curated day summary.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      dir="rtl"
      lang="he"
      className="relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-slate-900 via-slate-900/80 to-indigo-950/40 shadow-xl shadow-indigo-950/30"
      style={{ animation: "slideIn 0.45s ease-out" }}
    >
      {/* Subtle glow */}
      <div className="pointer-events-none absolute -top-24 -right-24 w-64 h-64 rounded-full bg-indigo-600/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-24 w-64 h-64 rounded-full bg-violet-600/15 blur-3xl" />

      <div className="relative p-5 flex flex-col gap-4">
        {/* Header row (LTR for the icon + refresh button) */}
        <div dir="ltr" className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center">
              <Sparkles className="text-indigo-300" size={15} />
            </div>
            <div>
              <p className="text-white text-sm font-semibold tracking-tight">
                Daily Briefing
              </p>
              <p className="text-slate-500 text-[11px] -mt-0.5">
                {session?.user?.name ?? session?.user?.email ?? "Your day"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <AIBadge ai={activeAI} size="xs" />
            <button
              onClick={handleSpeak}
              disabled={!markdown || loading}
              className="p-2 rounded-xl bg-white/5 border border-white/10 text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors disabled:opacity-40"
              aria-label={speaking ? "עצור הקראה" : "הקרא בעברית"}
              title={speaking ? "Stop speaking" : "Read aloud"}
            >
              {speaking ? <Square size={13} /> : <Volume2 size={14} />}
            </button>
            <button
              onClick={() => void fetchSummary()}
              disabled={loading}
              className="p-2 rounded-xl bg-white/5 border border-white/10 text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors disabled:opacity-50"
              aria-label="Refresh briefing"
              title="Refresh briefing"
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
        {loading && !markdown && (
          <div className="flex flex-col gap-2 py-2">
            <div className="h-5 w-2/3 bg-white/[0.06] rounded-lg animate-pulse" />
            <div className="h-3 w-full bg-white/[0.04] rounded animate-pulse" />
            <div className="h-3 w-5/6 bg-white/[0.04] rounded animate-pulse" />
            <div className="h-3 w-3/4 bg-white/[0.04] rounded animate-pulse" />
          </div>
        )}

        {error && !loading && (
          <div className="flex items-start gap-2 p-3 rounded-2xl bg-red-950/30 border border-red-500/20" dir="ltr">
            <AlertCircle size={14} className="text-red-400 mt-0.5 flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-red-300 text-xs font-medium">Couldn&apos;t load today&apos;s briefing</p>
              <p className="text-red-400/70 text-[11px] mt-0.5 break-words">{error}</p>
            </div>
          </div>
        )}

        {markdown && !loading && (
          <div className="flex flex-col gap-3">
            {blocks.map((b, i) => (
              <BlockView key={i} block={b} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
