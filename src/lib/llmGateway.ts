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
  const result = await model.generateContent(args.userPrompt, { timeout: 20_000 });
  const text = result.response.text();
  if (!text) throw new Error("Gemini returned an empty response");
  return text;
}

// xAI's OpenAI-compatible endpoint. The "grok-beta" model was retired — the
// current production-grade fast model is "grok-4-fast". Override with
// XAI_MODEL if you need to pin a specific snapshot.
const DEFAULT_XAI_MODEL = "grok-4-fast";
const XAI_BASE_URL = "https://api.x.ai/v1";

async function callGrok(args: RunArgs): Promise<string> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error("XAI_API_KEY is not set on the server");
  }

  const model = process.env.XAI_MODEL ?? DEFAULT_XAI_MODEL;
  console.info(`[VoicePlan] Grok fallback — model=${model}, key length=${apiKey.length}`);

  const client = new OpenAI({
    apiKey,
    baseURL: XAI_BASE_URL,
    timeout: 20_000,
    maxRetries: 0,
  });

  const wantsJson = args.responseMimeType === "application/json";

  const completion = await client.chat.completions.create({
    model,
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

// Run the prompt against Gemini first; on ANY failure (including invalid API
// key, rate limit, network blip, empty response), transparently retry against
// Grok. The caller learns which provider answered via `activeAI`.
export async function runWithFallback(args: RunArgs): Promise<RunResult> {
  try {
    const text = await callGemini(args);
    return { text, activeAI: "gemini" };
  } catch (geminiErr) {
    const geminiMsg = geminiErr instanceof Error ? geminiErr.message : String(geminiErr);
    console.warn("[VoicePlan] Gemini failed — falling back to Grok:", geminiMsg);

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
