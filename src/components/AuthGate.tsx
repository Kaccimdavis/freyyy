"use client";

import { useState, type FormEvent } from "react";

type Mode = "login" | "register";

const TIMEZONES = [
  "Africa/Kampala",
  "Africa/Nairobi",
  "Africa/Johannesburg",
  "Africa/Lagos",
  "Europe/London",
  "Europe/Paris",
  "America/New_York",
  "America/Los_Angeles",
  "Asia/Dubai",
  "Asia/Singapore",
  "UTC",
];

export default function AuthGate() {
  const [mode, setMode] = useState<Mode>("login");
  const [emailOpen, setEmailOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [timezone, setTimezone] = useState("Africa/Kampala");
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
          : { action: "register", name, email, password, timezone }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Authentication failed. Try again.");
      window.location.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to authenticate. Try again.");
      setBusy(false);
    }
  }

  const inputClass = "h-12 w-full rounded-xl border border-white/15 bg-black/55 px-4 text-sm text-white outline-none backdrop-blur-xl transition placeholder:text-white/35 focus:border-[#B7FF45]/80 focus:ring-2 focus:ring-[#B7FF45]/15";
  const outlineButton = "flex h-[46px] w-full items-center justify-center gap-3 rounded-full border border-white/35 bg-black/55 px-5 text-[15px] font-semibold tracking-wide text-white shadow-[0_8px_28px_rgba(0,0,0,0.38)] backdrop-blur-xl transition hover:border-[#B7FF45]/80 hover:bg-black/70 active:scale-[0.99]";

  return (
    <main className="relative isolate min-h-[100svh] overflow-hidden bg-[#050605] text-white">
      <div aria-hidden="true" className="absolute inset-0 -z-30 bg-[url('/freyr-welcome-statue.png')] bg-cover bg-[center_42%] bg-no-repeat" />
      <div aria-hidden="true" className="absolute inset-0 -z-20 bg-black/15" />
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-black/35 via-transparent to-black/75" />
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_50%_45%,transparent_25%,rgba(0,0,0,0.35)_100%)]" />

      <div className="relative min-h-[100svh]">
        <div className="absolute left-1/2 top-[51.5%] w-full -translate-x-1/2 -translate-y-1/2 px-3 text-center">
          <div className="select-none whitespace-nowrap text-[clamp(2.65rem,12vw,5.6rem)] font-semibold leading-none tracking-[0.24em] text-white [text-shadow:0_4px_22px_rgba(0,0,0,0.5)]">
            FREYR<span className="text-[#B7FF45]">.</span>
          </div>
        </div>

        <section className="absolute bottom-[17.5%] left-1/2 w-[min(82%,460px)] -translate-x-1/2 space-y-3">
          <button
            type="button"
            onClick={() => setError("Google sign-in is not configured on this deployment yet. Continue with email for now.")}
            className={outlineButton}
          >
            <span aria-hidden="true" className="text-[17px] font-black text-[#B7FF45]">G</span>
            <span>Continue with Google</span>
          </button>
          <button
            type="button"
            onClick={() => { setEmailOpen(true); setError(""); }}
            className={outlineButton}
          >
            <span aria-hidden="true" className="h-[11px] w-[11px] rounded-full bg-[#B7FF45] shadow-[0_0_12px_rgba(183,255,69,0.45)]" />
            <span>Continue with email</span>
          </button>

          <label className="flex h-[46px] w-full items-center justify-center gap-3 rounded-full border border-white/35 bg-black/60 px-5 text-[15px] font-semibold tracking-wide text-white shadow-[0_8px_28px_rgba(0,0,0,0.38)] backdrop-blur-xl">
            <span>{timezone}</span>
            <select
              aria-label="Timezone"
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            >
              {TIMEZONES.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
            </select>
            <span aria-hidden="true" className="text-[#B7FF45]">▼</span>
          </label>
          {error && !emailOpen && (
            <p role="alert" className="rounded-xl border border-white/15 bg-black/75 px-4 py-3 text-center text-xs leading-5 text-white/85 backdrop-blur-xl">
              {error}
            </p>
          )}
        </section>

        <footer className="absolute bottom-[3.2%] left-0 flex w-full items-center justify-center gap-5 px-4 text-[14px] font-semibold tracking-wide text-white/75 sm:text-base">
          <a href="/legal/privacy" className="transition hover:text-white">Privacy Policy</a>
          <span aria-hidden="true" className="text-white/55">•</span>
          <a href="/legal/terms" className="transition hover:text-white">Terms of Use</a>
        </footer>
      </div>

      {emailOpen && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/70 px-5 py-8 backdrop-blur-md">
          <section className="w-full max-w-[420px] rounded-[26px] border border-white/20 bg-[#0a0c0b]/90 p-6 shadow-2xl shadow-black/60 sm:p-8">
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.24em] text-[#B7FF45]">Freyr secure access</p>
                <h1 className="text-2xl font-semibold tracking-tight">{mode === "login" ? "Welcome back" : "Create account"}</h1>
                <p className="mt-2 text-sm text-white/55">{mode === "login" ? "Sign in with your email and password." : "Create your Freyr account."}</p>
              </div>
              <button type="button" aria-label="Close email sign-in" onClick={() => { setEmailOpen(false); setError(""); }} className="rounded-full border border-white/15 px-3 py-1 text-lg text-white/65 hover:text-white">×</button>
            </div>

            <div className="mb-5 grid grid-cols-2 rounded-xl border border-white/10 bg-black/35 p-1">
              <button type="button" onClick={() => { setMode("login"); setError(""); }} className={`rounded-lg py-2.5 text-xs font-semibold transition ${mode === "login" ? "bg-white/15 text-white" : "text-white/45"}`}>Sign in</button>
              <button type="button" onClick={() => { setMode("register"); setError(""); }} className={`rounded-lg py-2.5 text-xs font-semibold transition ${mode === "register" ? "bg-white/15 text-white" : "text-white/45"}`}>Create account</button>
            </div>

            <form onSubmit={submit} className="space-y-4">
              {mode === "register" && (
                <label className="block space-y-2 text-[11px] font-medium uppercase tracking-[0.13em] text-white/60">Full name
                  <input required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" className={inputClass} />
                </label>
              )}
              <label className="block space-y-2 text-[11px] font-medium uppercase tracking-[0.13em] text-white/60">Email address
                <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" className={inputClass} />
              </label>
              <label className="block space-y-2 text-[11px] font-medium uppercase tracking-[0.13em] text-white/60">Password
                <input required type="password" minLength={mode === "register" ? 8 : 6} maxLength={120} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "register" ? "At least 8 characters" : "Enter your password"} className={inputClass} />
              </label>
              {error && <p role="alert" className="rounded-xl border border-red-400/25 bg-red-500/10 px-4 py-3 text-xs leading-5 text-red-200">{error}</p>}
              <button disabled={busy} type="submit" className="h-12 w-full rounded-xl bg-[#B7FF45] text-sm font-bold text-[#10140a] shadow-[0_8px_28px_rgba(183,255,69,0.15)] transition hover:bg-[#c8ff70] disabled:cursor-wait disabled:opacity-60">
                {busy ? "Please wait…" : mode === "login" ? "Sign in to Freyr" : "Create account"}
              </button>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
