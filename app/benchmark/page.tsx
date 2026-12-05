"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Clock3, LoaderCircle, Play, ShieldCheck, Sparkles } from "lucide-react";

type ModelKey = "klein" | "phoenix" | "lucid";
type PromptKey = "portrait" | "product" | "environment";
type Result = { url: string; duration: number; model: ModelKey; prompt: PromptKey };

const models: { id: ModelKey; name: string; detail: string; note: string }[] = [
  { id: "klein", name: "FLUX.2 Klein 4B", detail: "Current production baseline", note: "Apache 2.0 · lowest estimated usage" },
  { id: "phoenix", name: "Leonardo Phoenix 1.0", detail: "Experimental alternative", note: "25 steps · higher estimated usage" },
  { id: "lucid", name: "Leonardo Lucid Origin", detail: "Experimental alternative", note: "25 steps · higher estimated usage" },
];

const prompts: { id: PromptKey; name: string; description: string }[] = [
  { id: "portrait", name: "Editorial portrait", description: "Skin texture, facial realism and anatomy" },
  { id: "product", name: "Luxury product", description: "Glass, reflections, materials and lighting" },
  { id: "environment", name: "Cinematic environment", description: "Composition, atmosphere and fine detail" },
];

export default function BenchmarkPage() {
  const [model, setModel] = useState<ModelKey>("klein");
  const [prompt, setPrompt] = useState<PromptKey>("portrait");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => () => results.forEach((result) => URL.revokeObjectURL(result.url)), [results]);

  async function runTest() {
    if (busy) return;
    setBusy(true);
    setError("");
    const started = performance.now();
    try {
      const response = await fetch("/api/benchmark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, prompt }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "Benchmark request failed.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const duration = Math.round(performance.now() - started);
      setElapsed(duration);
      setResults((current) => [{ url, duration, model, prompt }, ...current]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The test failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function clearResults() {
    results.forEach((result) => URL.revokeObjectURL(result.url));
    setResults([]);
    setElapsed(0);
  }

  return (
    <main className="min-h-screen bg-[#070812] px-4 py-8 text-[#f4f3ff] sm:px-8">
      <div className="mx-auto max-w-6xl">
        <Link href="/" className="inline-flex items-center gap-2 text-sm text-slate-400 transition hover:text-white"><ArrowLeft size={16} /> Back to Murimagine</Link>
        <header className="mt-9 max-w-3xl">
          <p className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.22em] text-cyan-300"><Sparkles size={13} /> Experimental lab</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">Model benchmark</h1>
          <p className="mt-4 text-sm leading-7 text-slate-400 sm:text-base">Compare real outputs from the current engine and two alternatives. Run one test at a time, using the same fixed prompts and 1024 × 1024 output size.</p>
        </header>

        <div className="mt-8 grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
          <section className="h-fit rounded-2xl border border-white/10 bg-[#0c0e1b] p-5">
            <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Test configuration</h2><span className="rounded-full border border-amber-300/20 bg-amber-300/10 px-2.5 py-1 text-[10px] text-amber-200">Manual runs only</span></div>
            <label className="mt-6 block text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">Model</label>
            <div className="mt-2 space-y-2">
              {models.map((item) => <button key={item.id} onClick={() => setModel(item.id)} disabled={busy} className={`w-full rounded-xl border p-3 text-left transition ${model === item.id ? "border-violet-300/50 bg-violet-500/10" : "border-white/10 bg-white/[0.02] hover:border-white/20"} disabled:opacity-50`}>
                <span className="flex items-center justify-between text-xs font-semibold">{item.name}{model === item.id && <span className="text-violet-200">Selected</span>}</span>
                <span className="mt-1 block text-[10px] text-slate-400">{item.detail}</span>
                <span className="mt-1 block text-[10px] text-slate-500">{item.note}</span>
              </button>)}
            </div>

            <label className="mt-6 block text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">Test prompt</label>
            <div className="mt-2 space-y-2">
              {prompts.map((item) => <button key={item.id} onClick={() => setPrompt(item.id)} disabled={busy} className={`w-full rounded-xl border p-3 text-left transition ${prompt === item.id ? "border-cyan-300/40 bg-cyan-400/[0.07]" : "border-white/10 bg-white/[0.02] hover:border-white/20"} disabled:opacity-50`}>
                <span className="block text-xs font-semibold">{item.name}</span><span className="mt-1 block text-[10px] text-slate-500">{item.description}</span>
              </button>)}
            </div>

            <button onClick={runTest} disabled={busy} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-blue-600 px-4 py-3.5 text-xs font-semibold text-white shadow-lg shadow-violet-950/30 transition hover:brightness-110 disabled:cursor-wait disabled:opacity-50">
              {busy ? <><LoaderCircle size={15} className="animate-spin" /> Generating test…</> : <><Play size={14} /> Run selected test</>}
            </button>
            {error && <p role="alert" className="mt-3 rounded-lg border border-rose-400/20 bg-rose-500/10 p-3 text-xs leading-5 text-rose-200">{error}</p>}
            <div className="mt-5 space-y-2 border-t border-white/[0.07] pt-4 text-[10px] leading-5 text-slate-500">
              <p className="flex items-center gap-2 text-slate-300"><ShieldCheck size={13} /> Free-first safeguards</p>
              <p>Each click runs exactly one model request. No automatic batch, no paid fallback, and no production model switch.</p>
              <p>Benchmark endpoint limit: 3 requests per minute per server instance. Cloudflare's account-level free quota still applies.</p>
            </div>
          </section>

          <section>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-sm font-semibold">Comparison gallery</h2><p className="mt-1 text-[11px] text-slate-500">Results stay in this tab only; refresh clears this gallery.</p></div>
              <button onClick={clearResults} disabled={!results.length || busy} className="rounded-lg border border-white/10 px-3 py-2 text-[11px] text-slate-400 transition hover:bg-white/[0.05] disabled:opacity-30">Clear results</button>
            </div>
            {busy && <div className="mt-4 flex items-center gap-3 rounded-xl border border-violet-300/20 bg-violet-500/[0.07] p-4 text-xs text-violet-100"><LoaderCircle size={16} className="animate-spin" /> Generating one image with {models.find((item) => item.id === model)?.name}…</div>}
            {results.length ? <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {results.map((result, index) => <article key={result.url} className="overflow-hidden rounded-2xl border border-white/10 bg-[#0c0e1b]">
                <div className="aspect-square bg-[#101322]"><img src={result.url} alt={`${result.model} ${result.prompt} benchmark result`} className="h-full w-full object-contain" /></div>
                <div className="p-4">
                  <div className="flex items-start justify-between gap-3"><div><h3 className="text-xs font-semibold">{models.find((item) => item.id === result.model)?.name}</h3><p className="mt-1 text-[10px] text-slate-400">{prompts.find((item) => item.id === result.prompt)?.name}</p></div><span className="flex items-center gap-1 text-[10px] tabular-nums text-cyan-200"><Clock3 size={11} /> {(result.duration / 1000).toFixed(1)}s</span></div>
                  <p className="mt-2 text-[10px] text-slate-600">Run {results.length - index} · 1024 × 1024</p>
                  <a href={result.url} download={`murimagine-${result.model}-${result.prompt}.png`} className="mt-3 inline-flex rounded-lg border border-white/10 px-3 py-2 text-[10px] text-slate-300 hover:bg-white/[0.05]">Download image</a>
                </div>
              </article>)}
            </div> : <div className="mt-4 flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#0c0e1b]/70 px-6 text-center">
              <div className="grid h-14 w-14 place-items-center rounded-2xl border border-violet-300/20 bg-violet-500/10"><Sparkles size={22} className="text-violet-200" /></div>
              <h3 className="mt-4 text-sm font-semibold">Your benchmark starts here</h3>
              <p className="mt-2 max-w-sm text-xs leading-6 text-slate-500">Choose a model and a test prompt, then run it. Generate the same prompt across different models to make a direct visual comparison.</p>
            </div>}
          </section>
        </div>
        <p className="mt-8 text-center text-[10px] tracking-[0.15em] text-slate-700">MURIMAGINE · EXPERIMENTAL MODEL LAB</p>
      </div>
    </main>
  );
}
