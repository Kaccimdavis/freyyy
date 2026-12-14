"use client";

import { useState, type FormEvent } from "react";
import { Bot, Send, UserRound } from "lucide-react";

type Message = { role: "user" | "assistant"; content: string };
const starters = ["How do I view my live signals?", "What does Pending mean?", "How do I use Analyze?"];

export function SupportChat() {
  const [messages, setMessages] = useState<Message[]>([
    { role: "assistant", content: "Hi. I’m Freyr Support. Ask me a simple question about using the app, signals, alerts, or Analyze." },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(text = input) {
    const content = text.trim();
    if (!content || busy) return;
    const next = [...messages, { role: "user" as const, content }];
    setMessages(next);
    setInput("");
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/support/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.slice(-12) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Support AI is unavailable.");
      setMessages([...next, { role: "assistant", content: data.reply }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Support AI is unavailable.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send();
  }

  return <section className="freyr-panel overflow-hidden">
    <div className="flex items-center gap-3 border-b border-outline p-4">
      <span className="grid size-9 place-items-center rounded-xl border border-accent/30 bg-accent/10 text-accent"><Bot size={18} /></span>
      <div><h2 className="text-[14px] font-semibold text-ink">Freyr Support AI</h2><p className="text-[11px] text-ink-tertiary">Quick help with the Freyr platform</p></div>
      <span className="ml-auto rounded-full border border-bull/25 px-2 py-1 text-[9px] text-bull">AI assistant</span>
    </div>
    <div className="max-h-[360px] space-y-3 overflow-y-auto p-3" aria-live="polite">
      {messages.map((message, index) => <div key={index} className={`flex gap-2 ${message.role === "user" ? "justify-end" : "justify-start"}`}>
        {message.role === "assistant" && <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg bg-inset text-ink-secondary"><Bot size={13} /></span>}
        <p className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2.5 text-[12px] leading-relaxed ${message.role === "user" ? "bg-accent/10 text-ink" : "bg-inset text-ink-secondary"}`}>{message.content}</p>
        {message.role === "user" && <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg bg-inset text-ink-secondary"><UserRound size={13} /></span>}
      </div>)}
      {busy && <p className="pl-8 text-[11px] text-ink-tertiary">Freyr Support is typing…</p>}
      {error && <p className="rounded-lg border border-bear/25 bg-bear/5 p-2.5 text-[11px] text-bear">{error}</p>}
    </div>
    {messages.length === 1 && <div className="flex flex-wrap gap-2 px-3 pb-3">{starters.map(item => <button key={item} type="button" onClick={() => void send(item)} className="rounded-full border border-outline px-3 py-1.5 text-[10px] text-ink-secondary hover:border-accent/50 hover:text-ink">{item}</button>)}</div>}
    <form onSubmit={submit} className="flex gap-2 border-t border-outline p-3">
      <label className="sr-only" htmlFor="freyr-support-message">Ask Freyr Support</label>
      <input id="freyr-support-message" value={input} onChange={event => setInput(event.target.value)} maxLength={1200} placeholder="Ask a question…" disabled={busy} className="min-w-0 flex-1 rounded-lg border border-outline bg-inset px-3 py-2.5 text-[12px] text-ink outline-none placeholder:text-ink-tertiary focus:border-accent/50" />
      <button type="submit" disabled={busy || !input.trim()} aria-label="Send message" className="grid size-10 shrink-0 place-items-center rounded-lg border border-accent/30 text-accent disabled:opacity-40"><Send size={15} /></button>
    </form>
    <p className="px-3 pb-3 text-[9px] leading-relaxed text-ink-tertiary">For general app help only. Never share passwords, broker keys, or payment details. AI responses can be wrong; trading decisions remain with you and the live signal details in Freyr.</p>
  </section>;
}
