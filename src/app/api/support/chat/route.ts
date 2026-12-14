import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

const SYSTEM_PROMPT = `You are Freyr Support, a concise in-app assistant for the Freyr trading platform.
Help users with simple questions about navigating Freyr, understanding app features, signal-card labels, alerts, Analyze, risk terminology, and basic troubleshooting.
Use plain language and short step-by-step instructions.
Never claim to see a user's account, live trades, balances, subscriptions, or current market data. Never invent signal details or promise that a trade will win.
Do not generate, recommend, or modify trading signals, entries, stop losses, take profits, position sizes, or investment decisions. Explain that live trade decisions come from Freyr's ModFlow engine and users must inspect the actual signal card.
For account access, billing disputes, security issues, or anything requiring private account data, direct the user to the human support contact shown on this page or their workspace administrator.
Never ask for passwords, API keys, broker credentials, payment-card details, or other secrets.
If a question is outside Freyr support, say briefly that you can only help with Freyr and basic platform questions.`;

export async function POST(request: NextRequest) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return NextResponse.json({ error: "Freyr Support AI is not configured yet. Please use the support contact below." }, { status: 503 });

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid message." }, { status: 400 }); }
  const messages = (body as { messages?: unknown })?.messages;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 12) {
    return NextResponse.json({ error: "Send between 1 and 12 messages per conversation." }, { status: 400 });
  }
  const safeMessages: { role: "user" | "assistant"; content: string }[] = [];
  for (const item of messages) {
    if (!item || typeof item !== "object") return NextResponse.json({ error: "Invalid message format." }, { status: 400 });
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string" || !content.trim() || content.length > 1200) {
      return NextResponse.json({ error: "Each message must be under 1,200 characters." }, { status: 400 });
    }
    safeMessages.push({ role, content: content.trim() });
  }
  if (safeMessages[safeMessages.length - 1]?.role !== "user") {
    return NextResponse.json({ error: "The latest message must be from you." }, { status: 400 });
  }

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "llama-3.1-8b-instant",
        messages: [{ role: "system", content: SYSTEM_PROMPT }, ...safeMessages],
        temperature: 0.3,
        max_tokens: 350,
      }),
      signal: AbortSignal.timeout(18_000),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("Freyr Support AI Groq provider error:", response.status, data?.error?.type ?? "unknown");
      return NextResponse.json({ error: "Support AI is temporarily unavailable. Please try again or use the support contact below." }, { status: 502 });
    }
    const answer = data?.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) throw new Error("Empty support response");
    return NextResponse.json({ reply: answer.trim() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Freyr Support AI request failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Support AI could not respond. Please try again shortly." }, { status: 503 });
  }
}
