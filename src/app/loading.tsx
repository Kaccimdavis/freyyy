export default function Loading() {
  return (
    <main aria-label="Loading Freyr" aria-busy="true" className="min-h-screen bg-canvas text-ink">
      <div className="mx-auto flex min-h-screen w-full max-w-[1160px] flex-col lg:flex-row">
        <aside className="hidden w-[226px] shrink-0 border-r border-ink/[0.07] p-4 lg:block">
          <div className="mb-8 flex items-center gap-2"><span className="size-7 animate-pulse rounded-lg bg-ink/[0.08]" /><span className="h-4 w-16 animate-pulse rounded bg-ink/[0.08]" /></div>
          <div className="space-y-3">{Array.from({ length: 13 }, (_, i) => <div key={i} className="h-8 animate-pulse rounded-xl bg-ink/[0.05]" />)}</div>
        </aside>
        <section className="min-w-0 flex-1">
          <header className="flex h-[56px] items-center justify-between border-b border-ink/[0.07] px-4 lg:px-6">
            <div className="flex items-center gap-2"><span className="size-7 animate-pulse rounded-lg bg-ink/[0.08] lg:hidden" /><span className="h-4 w-20 animate-pulse rounded bg-ink/[0.08]" /></div>
            <span className="h-7 w-20 animate-pulse rounded-full bg-ink/[0.06]" />
          </header>
          <div className="space-y-5 p-4 pb-28 sm:p-6">
            <div className="flex items-center justify-between"><div className="space-y-2"><div className="h-7 w-32 animate-pulse rounded-lg bg-ink/[0.09]" /><div className="h-3 w-48 animate-pulse rounded bg-ink/[0.06]" /></div><div className="size-10 animate-pulse rounded-full bg-ink/[0.07]" /></div>
            <div className="grid grid-cols-3 gap-2 sm:gap-3">{Array.from({ length: 3 }, (_, i) => <div key={i} className="space-y-2"><div className="mx-auto h-3 w-16 animate-pulse rounded bg-ink/[0.07]" /><div className="h-[76px] animate-pulse rounded-2xl border border-ink/[0.06] bg-ink/[0.035] sm:h-24" /></div>)}</div>
            <div className="h-10 animate-pulse rounded-xl bg-ink/[0.05]" />
            <div className="h-56 animate-pulse rounded-[24px] border border-ink/[0.06] bg-ink/[0.035]" />
            <div className="h-40 animate-pulse rounded-[24px] border border-ink/[0.06] bg-ink/[0.035]" />
          </div>
        </section>
      </div>
      <div className="fixed inset-x-3 bottom-3 mx-auto h-[70px] max-w-[480px] animate-pulse rounded-[25px] border border-ink/[0.07] bg-ink/[0.04] lg:hidden" />
    </main>
  );
}
