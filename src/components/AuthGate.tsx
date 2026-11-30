"use client";

import { useState, type FormEvent } from "react";

type Mode = "login" | "register";

export default function AuthGate() {
  const [mode, setMode] = useState<Mode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(mode === "login"
          ? { action: "login", email, password }
          : { action: "register", name, email, password, timezone: "Africa/Nairobi" }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Authentication failed. Try again.");
      window.location.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to authenticate. Try again.");
      setBusy(false);
    }
  }

  const inputClass = "h-12 w-full rounded-xl border border-white/10 bg-black/35 px-4 text-sm text-white outline-none backdrop-blur-xl transition placeholder:text-white/30 focus:border-[#B7FF45]/70 focus:ring-2 focus:ring-[#B7FF45]/10";
  const labelClass = "block space-y-2 text-[11px] font-medium uppercase tracking-[0.13em] text-white/55";

  return (
    <main className="relative isolate flex min-h-[100svh] items-center justify-end overflow-hidden bg-[#080a0b] px-5 py-10 text-white sm:px-10 lg:px-[8vw]">
      <div aria-hidden="true" className="absolute inset-0 -z-30 bg-[url('/freyr-welcome-statue.png')] bg-cover bg-[position:28%_center] bg-no-repeat" />
      <div aria-hidden="true" className="absolute inset-0 -z-20 bg-black/55" />
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-r from-black/10 via-black/25 to-black/80" />
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_18%_48%,transparent_0%,rgba(0,0,0,0.12)_42%,rgba(0,0,0,0.68)_100%)]" />

      <section className="relative w-full max-w-[440px]">
        <header className="mb-8 text-center">
          <div className="mb-3 flex items-center justify-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/[0.07] text-xl font-semibold shadow-lg shadow-black/30">F</span>
            <span className="text-[22px] font-semibold tracking-[0.28em]">FREYR<span className="ml-1 text-[#B7FF45]">.</span></span>
          </div>
          <p className="text-[10px] font-medium uppercase tracking-[0.28em] text-white/55">Intelligence. Precision. Execution.</p>
        </header>

        <div className="rounded-[26px] border border-white/[0.16] bg-[#101315]/70 p-7 shadow-[0_28px_100px_rgba(0,0,0,0.62)] backdrop-blur-2xl sm:p-9">
          <div className="mb-7">
            <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.24em] text-[#B7FF45]">Private trading terminal</p>
            <h1 className="text-[28px] font-semibold tracking-tight">{mode === "login" ? "Welcome back" : "Create your account"}</h1>
            <p className="mt-2 text-sm leading-6 text-white/50">
              {mode === "login" ? "Sign in to continue to your Freyr workspace." : "Create your secure account and enter the Freyr terminal."}
            </p>
          </div>

          <div className="mb-6 grid grid-cols-2 rounded-xl border border-white/10 bg-black/25 p-1">
            <button type="button" onClick={() => { setMode("login"); setError(""); }} className={`rounded-lg py-2.5 text-xs font-semibold transition ${mode === "login" ? "bg-white/[0.11] text-white shadow-inner" : "text-white/40 hover:text-white/75"}`}>Sign in</button>
            <button type="button" onClick={() => { setMode("register"); setError(""); }} className={`rounded-lg py-2.5 text-xs font-semibold transition ${mode === "register" ? "bg-white/[0.11] text-white shadow-inner" : "text-white/40 hover:text-white/75"}`}>Create account</button>
          </div>

          <form onSubmit={submit} className="space-y-4">
            {mode === "register" && (
              <label className={labelClass}>Full name
                <input required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className={inputClass} />
              </label>
            )}
            <label className={labelClass}>Email address
              <input required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" className={inputClass} />
            </label>
            <label className={labelClass}>Password
              <input required type="password" minLength={mode === "register" ? 8 : 6} maxLength={120} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={mode === "register" ? "At least 8 characters" : "Enter your password"} className={inputClass} />
            </label>
            {error && <p role="alert" className="rounded-xl border border-red-400/25 bg-red-500/10 px-4 py-3 text-xs leading-5 text-red-200">{error}</p>}
            <button disabled={busy} type="submit" className="mt-2 h-12 w-full rounded-xl bg-[#B7FF45] text-sm font-bold text-[#10140a] shadow-[0_8px_28px_rgba(183,255,69,0.15)] transition hover:bg-[#c8ff70] disabled:cursor-wait disabled:opacity-60">
              {busy ? "Please wait…" : mode === "login" ? "Sign in to Freyr" : "Create account"}
            </button>
          </form>

          <p className="mt-6 text-center text-[11px] leading-5 text-white/35">
            {mode === "login" ? "New to Freyr? " : "Already have an account? "}
            <button type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }} className="font-semibold text-[#B7FF45] hover:text-white">
              {mode === "login" ? "Create an account" : "Sign in"}
            </button>
          </p>
        </div>
        <footer className="mt-6 flex items-center justify-center gap-5 text-[10px] tracking-wide text-white/35">
          <a href="/privacy" className="transition hover:text-white/70">Privacy Policy</a>
          <span className="h-1 w-1 rounded-full bg-white/20" />
          <a href="/terms" className="transition hover:text-white/70">Terms</a>
        </footer>
      </section>
    </main>
  );
}
