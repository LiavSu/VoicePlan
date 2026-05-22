import { GoogleGenerativeAI } from "@google/generative-ai";
import OpenAI from "openai";

export type ActiveAI = "gemini" | "grok";

interface RunArgs {
  systemPrompt: string;
  userPrompt: string;
  responseMimeType?: "application/json" | "text/plain";
}

interface RunResult {
  text: string;
  activeAI: ActiveAI;
}

export class LLMGatewayError extends Error {
  geminiError: string;
  grokError: string;
  constructor(geminiError: string, grokError: string) {
    super(`Both providers failed. Gemini: ${geminiError}. Grok: ${grokError}.`);
    this.name = "LLMGatewayError";
    this.geminiError = geminiError;
    this.grokError = grokError;
  }
}

// Returns true when a Gemini SDK error indicates we should fall back to Grok
// rather than abort. 429 (rate limit), 5xx, and network blips qualify.
function shouldFallback(err: unknown): boolean {
  if (!(err instanceof Error)) return true;
  const msg = err.message.toLowerCase();
  if (msg.includes("429") || msg.includes("rate")) return true;
  if (msg.includes("500") || msg.includes("502") || msg.includes("503") || msg.includes("504")) return true;
  if (msg.includes("quota") || msg.includes("exhaust")) return true;
  if (msg.includes("fetch") || msg.includes("network") || msg.includes("timeout")) return true;
  // Default: fall back. Both providers should be tried for any failure that
  // is not a programmer mistake — and programmer mistakes are caught in dev.
  return true;
}

async function callGemini(args: RunArgs): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: "gemini-2.5-flash",
    systemInstruction: args.systemPrompt,
    generationConfig: {
      responseMimeType: args.responseMimeType ?? "text/plain",
    },
  });
  const result = await model.generateContent(args.userPrompt);
  const text = result.response.text();
  if (!text) throw new Error("Gemini returned an empty response");
  return text;
}

async function callGrok(args: RunArgs): Promise<string> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) throw new Error("XAI_API_KEY is not set");

  const client = new OpenAI({
    apiKey,
    baseURL: "https://api.x.ai/v1",
  });

  const wantsJson = args.responseMimeType === "application/json";

  const completion = await client.chat.completions.create({
    model: "grok-beta",
    messages: [
      { role: "system", content: args.systemPrompt },
      { role: "user", content: args.userPrompt },
    ],
    ...(wantsJson ? { response_format: { type: "json_object" as const } } : {}),
    temperature: 0.4,
  });

  const text = completion.choices[0]?.message?.content?.trim();
  if (!text) throw new Error("Grok returned an empty response");
  return text;
}

// Run the prompt against Gemini first; on rate limit or transient failure,
// transparently retry the same prompt against Grok. The caller learns which
// provider answered via `activeAI` so the UI can show the indicator badge.
export async function runWithFallback(args: RunArgs): Promise<RunResult> {
  try {
    const text = await callGemini(args);
    return { text, activeAI: "gemini" };
  } catch (geminiErr) {
    const geminiMsg = geminiErr instanceof Error ? geminiErr.message : String(geminiErr);
    console.warn("[VoicePlan] Gemini failed — attempting Grok fallback:", geminiMsg);

    if (!shouldFallback(geminiErr)) {
      throw new LLMGatewayError(geminiMsg, "skipped — non-recoverable Gemini error");
    }

    try {
      const text = await callGrok(args);
      console.info("[VoicePlan] Grok fallback succeeded.");
      return { text, activeAI: "grok" };
    } catch (grokErr) {
      const grokMsg = grokErr instanceof Error ? grokErr.message : String(grokErr);
      console.error("[VoicePlan] Grok fallback also failed:", grokMsg);
      throw new LLMGatewayError(geminiMsg, grokMsg);
    }
  }
}
