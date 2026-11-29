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
          : { action: "register", name, email, password }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Authentication failed. Try again.");
      window.location.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to authenticate. Try again.");
      setBusy(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#090a0c] px-5 py-12 text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(229,9,20,0.13),transparent_55%)]" />
      <section className="relative w-full max-w-[410px]">
        <div className="mb-10 flex items-center justify-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-lg font-black">F</div>
          <span className="text-xl font-semibold tracking-[0.16em]">FREYR</span>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#111316]/95 p-6 shadow-2xl shadow-black/40 sm:p-8">
          <p className="mb-2 text-[10px] font-semibold tracking-[0.2em] text-[#e50914]">TRADING INTELLIGENCE</p>
          <h1 className="text-2xl font-semibold tracking-tight">{mode === "login" ? "Welcome back" : "Create your account"}</h1>
          <p className="mt-2 text-sm leading-6 text-white/55">
            {mode === "login" ? "Sign in to access your Freyr workspace." : "Create an account to get started with Freyr."}
          </p>
          <form onSubmit={submit} className="mt-7 space-y-4">
            {mode === "register" && (
              <label className="block space-y-1.5 text-xs font-medium text-white/70">
                Full name
                <input required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className="h-11 w-full rounded-lg border border-white/10 bg-black/30 px-3 text-sm text-white outline-none transition focus:border-[#e50914]" />
              </label>
            )}
            <label className="block space-y-1.5 text-xs font-medium text-white/70">
              Email address
              <input required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-11 w-full rounded-lg border border-white/10 bg-black/30 px-3 text-sm text-white outline-none transition focus:border-[#e50914]" />
            </label>
            <label className="block space-y-1.5 text-xs font-medium text-white/70">
              Password
              <input required type="password" minLength={mode === "register" ? 8 : 6} maxLength={120} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} className="h-11 w-full rounded-lg border border-white/10 bg-black/30 px-3 text-sm text-white outline-none transition focus:border-[#e50914]" />
              {mode === "register" && <span className="block text-[11px] text-white/40">Use at least 8 characters.</span>}
            </label>
            {error && <p role="alert" className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
            <button disabled={busy} type="submit" className="h-11 w-full rounded-lg bg-[#e50914] text-sm font-semibold text-white transition hover:bg-[#c90812] disabled:cursor-wait disabled:opacity-60">
              {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
            </button>
          </form>
          <div className="mt-6 border-t border-white/10 pt-5 text-center text-sm text-white/55">
            {mode === "login" ? "New to Freyr?" : "Already have an account?"}{" "}
            <button type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }} className="font-semibold text-white underline decoration-white/30 underline-offset-4 hover:text-[#ff5962]">
              {mode === "login" ? "Create account" : "Sign in"}
            </button>
          </div>
        </div>
        <p className="mt-6 text-center text-[10px] tracking-wide text-white/30">SECURE ACCESS · FREYR TERMINAL</p>
      </section>
    </main>
  );
}
