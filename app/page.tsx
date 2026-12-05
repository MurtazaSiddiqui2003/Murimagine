 "use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDownToLine, ArrowUpRight, Check, ChevronDown, Clock3, ImagePlus, LoaderCircle, LockKeyhole, Maximize2, Minimize2, Plus, RotateCcw, Sparkles, WandSparkles, X, ZoomIn, ZoomOut } from "lucide-react";

type Ratio = "square" | "portrait" | "landscape" | "tall";
type SavedCreation = { id: string; blob: Blob; prompt: string; ratio: Ratio; createdAt: number };
type Creation = SavedCreation & { url: string };

const DB_NAME = "murimagine-library";
const STORE_NAME = "creations";
function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function readLibrary(): Promise<SavedCreation[]> {
  const db = await openLibrary();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).getAll();
    request.onsuccess = () => { db.close(); resolve(request.result as SavedCreation[]); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}
async function writeLibrary(items: SavedCreation[]): Promise<void> {
  const db = await openLibrary();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    items.forEach((item) => store.put(item));
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
async function removeFromLibrary(id: string): Promise<void> {
  const db = await openLibrary();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
async function emptyLibrary(): Promise<void> {
  const db = await openLibrary();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
type ReferenceImage = { id: string; name: string; preview: string; file: File };

const ratioOptions: { id: Ratio; label: string; size: string }[] = [
  { id: "square", label: "Square", size: "1:1" },
  { id: "portrait", label: "Portrait", size: "2:3" },
  { id: "landscape", label: "Landscape", size: "3:2" },
  { id: "tall", label: "Tall", size: "4:7" },
];

const examples = [
  { title: "Editorial portrait", prompt: "An elegant editorial portrait photographed on medium-format film, natural skin texture, sculptural soft window light, warm ivory studio, understated luxury fashion campaign, 85mm lens, realistic details." },
  { title: "Product photography", prompt: "Premium product photograph of a minimal amber glass perfume bottle on a sculptural limestone plinth, soft directional sunlight, subtle shadows, warm ivory backdrop, luxury beauty campaign, photorealistic, refined composition." },
  { title: "Cinematic landscape", prompt: "A cinematic futuristic Karachi skyline at blue hour, atmospheric haze over the Arabian Sea, contemporary architecture, subtle warm lights, realistic urban detail, premium film still, wide composition." },
];

export default function Home() {
  const [prompt, setPrompt] = useState("");
  const [ratio, setRatio] = useState<Ratio>("portrait");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [current, setCurrent] = useState<Creation | null>(null);
  const [editSource, setEditSource] = useState<Creation | null>(null);
  const [history, setHistory] = useState<Creation[]>([]);
  const [references, setReferences] = useState<ReferenceImage[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [showRatios, setShowRatios] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoom, setZoom] = useState(100);
  const canvasRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    readLibrary().then((saved) => {
      if (!active) return;
      const items = saved.sort((a, b) => b.createdAt - a.createdAt).slice(0, 12).map((item) => ({ ...item, url: URL.createObjectURL(item.blob) }));
      setHistory(items);
      // Keep the canvas empty on refresh; saved creations remain available in the gallery.
    }).catch(() => { if (active) setError("Could not load your saved library. Your new images can still be used in this session."); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    function syncFullscreen() {
      setIsFullscreen(document.fullscreenElement === canvasRef.current);
    }
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  async function toggleFullscreen() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      if (document.fullscreenElement === canvas) await document.exitFullscreen();
      else await canvas.requestFullscreen();
    } catch {
      setError("Fullscreen mode isn't available in this browser.");
    }
  }

  async function addReferenceFiles(files: FileList | null) {
    if (!files?.length) return;
    const remaining = 4 - references.length - (editSource ? 1 : 0);
    if (remaining <= 0) {
      setError("You can add up to 4 reference images.");
      return;
    }
    const selected = Array.from(files).slice(0, remaining);
    const added: ReferenceImage[] = [];
    try {
      for (const file of selected) {
        if (!file.type.startsWith("image/")) continue;
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Your browser couldn't process that image.");
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Couldn't prepare that reference image.")), "image/jpeg", 0.88);
        });
        const optimized = new File([blob], `${file.name.replace(/\\.[^.]+$/, "") || "reference"}.jpg`, { type: "image/jpeg" });
        added.push({
          id: crypto.randomUUID(),
          name: file.name,
          preview: URL.createObjectURL(blob),
          file: optimized,
        });
      }
      setReferences((current) => [...current, ...added].slice(0, 4));
      setError("");
    } catch (err) {
      added.forEach((item) => URL.revokeObjectURL(item.preview));
      setError(err instanceof Error ? err.message : "Couldn't process that reference image.");
    }
  }

  function removeReference(id: string) {
    setReferences((current) => {
      const item = current.find((image) => image.id === id);
      if (item) URL.revokeObjectURL(item.preview);
      return current.filter((image) => image.id !== id);
    });
  }

  async function saveHistory(next: Creation[]) {
    setHistory(next);
    try {
      await writeLibrary(next.map(({ id, blob, prompt, ratio, createdAt }) => ({ id, blob, prompt, ratio, createdAt })));
    } catch {
      setError("Image created, but browser storage is full or unavailable. Download it to keep a copy.");
    }
  }

  async function generate() {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const formData = new FormData();
      formData.set("prompt", prompt.trim());
      formData.set("aspectRatio", ratio);
      if (editSource) {
        const sourceResponse = await fetch(editSource.url);
        if (!sourceResponse.ok) throw new Error("Could not load the selected image for editing.");
        const sourceBlob = await sourceResponse.blob();
        const bitmap = await createImageBitmap(sourceBlob);
        const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Your browser could not prepare the image for editing.");
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        const sourceJpeg = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Could not prepare the image for editing.")), "image/jpeg", 0.88);
        });
        formData.append("referenceImages", new File([sourceJpeg], "image-to-edit.jpg", { type: "image/jpeg" }));
      }
      references.slice(0, editSource ? 3 : 4).forEach((reference) => formData.append("referenceImages", reference.file, reference.file.name));
      const response = await fetch("/api/generate", {
        method: "POST",
        body: formData,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || "Generation failed. Please try again.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const creation: Creation = {
        id: crypto.randomUUID(),
        url,
        blob,
        prompt: prompt.trim(),
        ratio,
        createdAt: Date.now(),
      };
      setCurrent(creation);
      setEditSource(null);
      await saveHistory([creation, ...history.filter((item) => item.id !== creation.id)].slice(0, 12));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function startEditing(creation: Creation | null) {
    if (!creation || busy) return;
    setEditSource(creation);
    setPrompt("");
    setError("");
    setReferences((items) => {
      items.slice(3).forEach((item) => URL.revokeObjectURL(item.preview));
      return items.slice(0, 3);
    });
  }

  function cancelEditing() {
    setEditSource(null);
    setPrompt("");
    setError("");
  }

  function download(creation: Creation | null) {
    if (!creation) return;
    const link = document.createElement("a");
    link.href = creation.url;
    link.download = `image-atelier-${creation.id.slice(0, 8)}.jpg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function deleteCreation(creation: Creation) {
    URL.revokeObjectURL(creation.url);
    const next = history.filter((item) => item.id !== creation.id);
    setHistory(next);
    if (current?.id === creation.id) setCurrent(next[0] || null);
    try { await removeFromLibrary(creation.id); } catch { setError("Could not remove that image from browser storage."); }
  }

  async function clearHistory() {
    history.forEach((item) => URL.revokeObjectURL(item.url));
    setHistory([]);
    setCurrent(null);
    try { await emptyLibrary(); } catch { setError("Could not clear the saved browser library."); }
  }

  const selectedRatio = ratioOptions.find((item) => item.id === ratio)!;

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#070812] text-[#f4f3ff] selection:bg-violet-500/30">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-0 overflow-hidden"><div className="absolute -top-48 left-[18%] h-[520px] w-[520px] rounded-full bg-violet-700/10 blur-[150px]" /><div className="absolute right-[-12rem] top-[28rem] h-[480px] w-[480px] rounded-full bg-cyan-500/[0.07] blur-[150px]" /><div className="absolute bottom-[-15rem] left-[-10rem] h-[420px] w-[420px] rounded-full bg-fuchsia-600/[0.06] blur-[140px]" /></div>
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#080914]/85 backdrop-blur-2xl">
        <div className="mx-auto flex h-[72px] max-w-[1440px] items-center justify-between px-4 sm:px-8">
          <a href="/" className="flex items-center gap-3" aria-label="Murimagine home">
            <img src="/images/murimagine-logo.png" alt="" className="h-11 w-11 rounded-xl object-contain" />
            <span>
              <span className="block text-[15px] font-semibold tracking-[-0.04em] text-white">Murimagine</span>
              <span className="mt-0.5 block text-[10px] uppercase tracking-[0.2em] text-violet-300/70">AI creative studio</span>
            </span>
          </a>
          <div className="flex items-center gap-3">
            <Link href="/benchmark" className="rounded-lg border border-cyan-300/20 bg-cyan-400/[0.06] px-3 py-2 text-[11px] font-medium text-cyan-100 transition hover:border-cyan-300/40 hover:bg-cyan-400/10">Model lab</Link>
            <div className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[0.035] px-3 py-2 text-xs text-slate-300 sm:flex">
              <LockKeyhole size={13} /> Private by default
            </div>
          </div>
          <button onClick={() => { setPrompt(""); setError(""); setEditSource(null); }} className="flex items-center gap-2 rounded-lg border border-violet-300/20 bg-violet-500/10 px-3 py-2.5 text-xs font-medium text-violet-100 transition hover:border-violet-300/40 hover:bg-violet-500/20 sm:px-4">
            <Plus size={15} /> <span className="hidden sm:inline">New creation</span><span className="sm:hidden">New</span>
          </button>
        </div>
      </header>

      <div className="relative z-10 mx-auto grid max-w-[1500px] gap-7 px-4 py-7 sm:px-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-8 lg:py-10">
        <section className="min-w-0">
          <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="mb-3 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.22em] text-cyan-300"><Sparkles size={13} /> Your imagination, rendered</div>
              <h1 className="max-w-2xl text-3xl font-semibold leading-tight tracking-[-0.055em] text-white sm:text-4xl lg:text-[48px]">Make something <span className="bg-gradient-to-r from-violet-300 via-fuchsia-300 to-cyan-200 bg-clip-text font-serif italic text-transparent">remarkable.</span></h1>
              <p className="mt-3 max-w-xl text-sm leading-6 text-slate-400">Describe the image in your head. We’ll turn your words into a visual starting point.</p>
            </div>
            <span className="mb-1 inline-flex items-center gap-2 text-[11px] text-slate-400"><span className="h-1.5 w-1.5 rounded-full bg-[#8e9b7c]" /> Early access · Personal workspace</span>
          </div>

          <div ref={canvasRef} className={`overflow-hidden rounded-2xl border border-white/10 bg-[#0c0e1b]/90 shadow-[0_24px_90px_rgba(0,0,0,0.35)] backdrop-blur-xl ${isFullscreen ? "flex min-h-screen flex-col rounded-none border-0" : ""}`}>
            <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3.5 sm:px-5">
              <span className="text-xs font-semibold tracking-wide text-slate-100">Canvas <span className="ml-2 text-[10px] font-normal uppercase tracking-[0.16em] text-slate-500">Live workspace</span></span>
              <div className="flex items-center gap-2">
                {current && <div className="hidden items-center gap-1 sm:flex">
                  <button type="button" onClick={() => setZoom((value) => Math.max(50, value - 25))} disabled={zoom <= 50} aria-label="Zoom out" className="grid h-7 w-7 place-items-center rounded-md border border-white/10 text-slate-300 hover:bg-white/10 disabled:opacity-30"><ZoomOut size={13} /></button>
                  <span className="min-w-10 text-center text-[10px] tabular-nums text-slate-400">{zoom}%</span>
                  <button type="button" onClick={() => setZoom((value) => Math.min(200, value + 25))} disabled={zoom >= 200} aria-label="Zoom in" className="grid h-7 w-7 place-items-center rounded-md border border-white/10 text-slate-300 hover:bg-white/10 disabled:opacity-30"><ZoomIn size={13} /></button>
                  <button type="button" onClick={() => setZoom(100)} className="rounded-md border border-white/10 px-2 py-1.5 text-[10px] text-slate-400 hover:bg-white/10">Reset</button>
                </div>}
                <button type="button" onClick={toggleFullscreen} aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"} className="grid h-7 w-7 place-items-center rounded-md border border-white/10 text-slate-300 hover:bg-white/10">{isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}</button>
                <span className="hidden items-center gap-1.5 text-[11px] text-slate-500 md:flex"><LockKeyhole size={12} /> Only saved in this browser</span>
              </div>
            </div>
            <div className={`relative flex min-h-[340px] flex-1 items-center justify-center overflow-auto bg-[radial-gradient(ellipse_at_center,_rgba(77,54,148,0.18),_rgba(12,14,27,0.96)_68%)] p-4 sm:min-h-[560px] sm:p-8 ${isFullscreen ? "min-h-0" : ""}`}>
              {current ? (
                <div className="group relative max-h-[660px] max-w-full">
                  <img src={current.url} alt={current.prompt} style={{ transform: `scale(${zoom / 100})`, transformOrigin: "center center" }} className="max-h-[620px] max-w-full rounded-lg object-contain shadow-[0_18px_80px_rgba(0,0,0,0.55)] ring-1 ring-white/10 transition-transform duration-200" />
                  <div className="absolute bottom-3 right-3 flex gap-2">
                    <button onClick={() => startEditing(current)} disabled={busy} className="flex items-center gap-2 rounded-lg border border-violet-300/30 bg-[#111326]/90 px-3 py-2.5 text-xs text-white shadow-lg backdrop-blur transition hover:border-violet-200/60 hover:bg-violet-950/90 disabled:opacity-50"><WandSparkles size={14} /> Edit this image</button>
                    <button onClick={() => download(current)} disabled={busy} className="flex items-center gap-2 rounded-lg border border-white/15 bg-[#111326]/90 px-3 py-2.5 text-xs text-white shadow-lg backdrop-blur transition hover:border-cyan-200/40 hover:bg-[#1b2038] disabled:opacity-50"><ArrowDownToLine size={14} /> Download</button>
                  </div>
                  {busy && (
                    <div role="status" aria-live="polite" className="absolute inset-0 flex flex-col items-center justify-center rounded-lg bg-[#080914]/75 text-center backdrop-blur-sm">
                      <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl border border-violet-300/25 bg-violet-500/15 shadow-[0_0_40px_rgba(139,92,246,0.25)]">
                        <LoaderCircle className="animate-spin text-violet-200" size={24} />
                      </div>
                      <p className="text-sm font-semibold text-white">{editSource ? "Applying your edits" : "Creating a new image"}</p>
                      <p className="mt-1 text-xs text-slate-300">Your current image is safe while we work</p>
                    </div>
                  )}
                </div>
              ) : busy ? (
                <div className="flex max-w-xs flex-col items-center text-center">
                  <div className="mb-5 grid h-16 w-16 place-items-center rounded-2xl border border-violet-300/20 bg-violet-500/10 shadow-[0_0_40px_rgba(139,92,246,0.15)]"><LoaderCircle className="animate-spin text-violet-300" size={26} /></div>
                  <h2 className="text-lg font-semibold tracking-tight text-white">Creating your image</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-400">The model is working on your prompt. First requests can take longer while the provider wakes up.</p>
                  <div className="mt-5 h-1 w-40 overflow-hidden rounded-full bg-white/10"><div className="h-full w-1/2 animate-pulse rounded-full bg-gradient-to-r from-violet-500 to-cyan-300" /></div>
                </div>
              ) : (
                <div className="flex max-w-sm flex-col items-center text-center">
                  <div className="relative mb-5 grid h-[82px] w-[82px] place-items-center rounded-2xl border border-violet-300/20 bg-violet-500/10 shadow-[0_0_45px_rgba(124,58,237,0.18)]">
                    <div className="absolute inset-2 rounded-xl border border-dashed border-violet-300/30" /><ImagePlus size={27} strokeWidth={1.2} className="text-violet-200" />
                  </div>
                  <h2 className="text-lg font-medium tracking-tight">Your next idea starts here</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-400">Your generated image will appear here. Start with a prompt or choose an idea from the inspiration panel.</p>
                  <div className="mt-5 flex items-center gap-2 text-[10px] uppercase tracking-[0.16em] text-slate-600"><span className="h-px w-7 bg-white/10" /> Image preview <span className="h-px w-7 bg-[#d9d3c9]" /></div>
                </div>
              )}
            </div>
            {error && <div role="alert" className="flex items-start gap-2 border-t border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm leading-5 text-rose-200"><X size={16} className="mt-0.5 shrink-0" />{error}</div>}
            <div className="p-4 sm:p-5">
              <div className="mb-2 flex items-center justify-between gap-3">
                <label htmlFor="prompt" className="block text-xs font-semibold text-slate-200">{editSource ? "Describe the changes" : "Describe your image"}</label>
                {editSource && <button type="button" onClick={cancelEditing} className="text-[11px] text-rose-300 underline underline-offset-2">Cancel editing</button>}
              </div>
              <textarea id="prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={1200} rows={4} placeholder={editSource ? "e.g. Change the background to a luxury hotel lobby, keep the person and outfit unchanged..." : "A beautiful editorial photograph of..."} className="w-full resize-y rounded-xl border border-white/10 bg-[#080a15] px-4 py-3.5 text-sm leading-6 text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-violet-400/60 focus:ring-2 focus:ring-violet-500/10" />
              <div className="mt-2 flex justify-between text-[10px] text-slate-500"><span>Be specific about lighting, materials, mood and composition.</span><span>{prompt.length}/1200</span></div>
              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between">
                  <label className="block text-xs font-semibold">Reference images <span className="font-normal text-slate-500">(optional · up to {editSource ? 3 : 4})</span></label>
                  <span className="text-[10px] text-slate-500">{references.length + (editSource ? 1 : 0)}/4 added</span>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className="hidden"
                  onChange={(event) => { void addReferenceFiles(event.target.files); event.target.value = ""; }}
                />
                <div
                  onDragEnter={(event) => {
                    event.preventDefault();
                    if (references.length < (editSource ? 3 : 4)) setIsDragging(true);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = references.length < (editSource ? 3 : 4) ? "copy" : "none";
                    if (references.length < (editSource ? 3 : 4)) setIsDragging(true);
                  }}
                  onDragLeave={(event) => {
                    event.preventDefault();
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    setIsDragging(false);
                    if (references.length >= (editSource ? 3 : 4)) {
                      setError(`You can add up to ${editSource ? 3 : 4} additional reference images${editSource ? " while editing" : ""}. Remove one before adding another.`);
                      return;
                    }
                    void addReferenceFiles(event.dataTransfer.files);
                  }}
                  className={`relative flex min-h-[112px] flex-wrap items-center gap-2 rounded-xl border border-dashed p-3 transition-colors ${isDragging ? "border-violet-300 bg-violet-500/10 ring-2 ring-violet-400/20" : "border-white/10 bg-[#080a15]"}`}
                >
                  {references.map((reference) => (
                    <div key={reference.id} className="group relative h-[82px] w-[82px] overflow-hidden rounded-lg border border-white/10 bg-[#14182a]">
                      <img src={reference.preview} alt={reference.name} className="h-full w-full object-cover" />
                      <button type="button" onClick={() => removeReference(reference.id)} aria-label={`Remove ${reference.name}`} className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-md bg-black/80 text-white opacity-100 transition hover:bg-rose-600"><X size={13} /></button>
                    </div>
                  ))}
                  {references.length < (editSource ? 3 : 4) && (
                    <button type="button" onClick={() => fileRef.current?.click()} className="flex h-[82px] min-w-[110px] flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-violet-300/20 bg-violet-500/[0.06] px-3 text-violet-200/80 transition hover:border-violet-300/50 hover:bg-violet-500/10">
                      <ImagePlus size={19} />
                      <span className="text-[10px] font-medium">Add reference</span>
                    </button>
                  )}
                  {isDragging && (
                    <div className="pointer-events-none absolute inset-x-0 z-10 flex justify-center">
                      <span className="border border-[#c8b69e] bg-white/95 px-4 py-2 text-xs font-semibold text-[#7d6245] shadow-sm">Drop images to add as references</span>
                    </div>
                  )}
                </div>
                <p className="mt-2 text-[10px] leading-5 text-slate-500">{editSource ? "The selected image is automatically included. Add up to 3 more references. " : "Drag and drop images here, or click Add reference. "}JPG, PNG or WebP · up to 4 images total.</p>
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <div className="relative">
                  <button onClick={() => setShowRatios(!showRatios)} className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2.5 text-xs text-slate-200 transition hover:border-white/20 hover:bg-white/[0.08]" aria-expanded={showRatios}>
                    <span className="inline-block h-3 w-3 border border-[#777168]" /> {selectedRatio.label} <span className="text-slate-500">{selectedRatio.size}</span><ChevronDown size={13} />
                  </button>
                  {showRatios && <div className="absolute bottom-full left-0 z-20 mb-2 min-w-[180px] rounded-xl border border-white/10 bg-[#111426] p-1 shadow-2xl">
                    {ratioOptions.map((option) => <button key={option.id} onClick={() => { setRatio(option.id); setShowRatios(false); }} className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-xs text-slate-200 hover:bg-white/[0.07]"><span>{option.label}</span><span className="text-[#9a958c]">{option.size}{ratio === option.id ? " ✓" : ""}</span></button>)}
                  </div>}
                </div>
                <button onClick={generate} disabled={!prompt.trim() || busy} className="flex min-w-[155px] items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-5 py-3 text-xs font-semibold text-white shadow-[0_8px_28px_rgba(109,40,217,0.28)] transition hover:brightness-110 hover:shadow-[0_8px_34px_rgba(109,40,217,0.42)] disabled:cursor-not-allowed disabled:opacity-40">
                  {busy ? <><LoaderCircle size={15} className="animate-spin" /> {editSource ? "Editing…" : "Generating…"}</> : editSource ? <><WandSparkles size={15} /> Apply edits <ArrowUpRight size={14} /></> : <><Sparkles size={15} /> Generate image <ArrowUpRight size={14} /> </>}
                </button>
              </div>
              <p className="mt-4 text-[10px] leading-5 text-slate-500">Generation depends on provider availability and free quota. This app never switches to a paid provider automatically.</p>
            </div>
          </div>

          <section className="mt-10">
            <div className="mb-4 flex items-end justify-between">
              <div><p className="text-[10px] uppercase tracking-[0.2em] text-cyan-300">A little inspiration</p><h2 className="mt-1 text-lg font-semibold tracking-tight text-white">Start with an idea</h2></div>
              <span className="text-[11px] text-slate-500">Tap to use a prompt</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {examples.map((example, index) => <button key={example.title} onClick={() => setPrompt(example.prompt)} className="group rounded-xl border border-white/10 bg-[#0c0e1b]/90 p-4 text-left transition hover:-translate-y-0.5 hover:border-violet-300/30 hover:bg-[#111426] hover:shadow-[0_12px_35px_rgba(0,0,0,0.25)]">
                <div className="mb-5 flex h-20 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500/15 via-blue-500/10 to-cyan-400/10 text-violet-200/80">
                  {index === 0 ? <Sparkles size={22} strokeWidth={1.2} /> : index === 1 ? <ImagePlus size={22} strokeWidth={1.2} /> : <WandSparkles size={22} strokeWidth={1.2} />}
                </div>
                <div className="flex items-center justify-between gap-2 text-xs font-semibold"><span>{example.title}</span><ArrowUpRight size={13} className="text-slate-500 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-cyan-200" /></div>
                <p className="mt-2 line-clamp-2 text-[11px] leading-5 text-slate-500">{example.prompt}</p>
              </button>)}
            </div>
          </section>
        </section>

        <aside className="min-w-0">
          <div className="rounded-2xl border border-white/10 bg-[#0c0e1b]/90 p-5 backdrop-blur-xl">
            <div className="flex items-center justify-between">
              <div><p className="text-[10px] uppercase tracking-[0.2em] text-[#9a7956]">Workspace</p><h2 className="mt-1 text-lg font-medium tracking-tight">Your creations</h2></div>
              <span className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 bg-white/[0.04]"><Clock3 size={16} className="text-violet-200" /></span>
            </div>
            <div className="mt-5 flex items-center justify-between border-y border-white/[0.07] py-3 text-xs"><span className="text-slate-500">Saved in this browser</span><span className="font-medium">{history.length} / 12 · {(history.reduce((total, item) => total + item.blob.size, 0) / (1024 * 1024)).toFixed(1)} MB</span></div>
            {history.length ? <div className="mt-4 grid grid-cols-2 gap-2">
              {history.map((item) => <div key={item.id} className={`group relative overflow-hidden rounded-lg border transition ${current?.id === item.id ? "border-violet-300 ring-2 ring-violet-400/20" : "border-white/10 hover:border-white/25"}`}>
                <button onClick={() => { setCurrent(item); setPrompt(item.prompt); setRatio(item.ratio); }} className="block w-full text-left">
                  <img src={item.url} alt="" className="aspect-[3/4] w-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                  <span className="absolute inset-x-0 bottom-0 truncate bg-[#080914]/90 px-2 py-2 text-[10px] text-slate-300 backdrop-blur">{item.prompt}</span>
                  {current?.id === item.id && <span className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded-md bg-violet-500 text-white"><Check size={12} /></span>}
                </button>
                <button onClick={() => void deleteCreation(item)} aria-label="Delete saved image" title="Delete image" className="absolute left-2 top-2 grid h-6 w-6 place-items-center rounded-md border border-white/15 bg-black/75 text-white opacity-0 transition hover:bg-rose-600 group-hover:opacity-100 focus:opacity-100"><X size={12} /></button>
              </div>)}
            </div> : <div className="mt-4 flex min-h-[180px] flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-[#080a15] px-5 text-center">
              <ImagePlus size={23} strokeWidth={1.2} className="text-violet-200/70" />
              <p className="mt-3 text-xs font-medium text-slate-200">Nothing here just yet</p><p className="mt-1 text-[11px] leading-5 text-slate-500">Your generated images will stay saved in this browser.</p>
            </div>}
            {history.length > 0 && <div className="mt-4 flex gap-2">
              <button onClick={() => download(current || history[0])} className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2.5 text-[11px] text-slate-200 hover:bg-white/[0.06]"><ArrowDownToLine size={13} /> Download selected</button>
              <button onClick={clearHistory} aria-label="Clear local history" className="rounded-lg border border-white/10 px-3 py-2.5 text-[11px] text-rose-300 hover:bg-rose-500/10"><X size={13} /></button>
            </div>}
          </div>
          <div className="mt-4 rounded-2xl border border-cyan-300/10 bg-gradient-to-br from-cyan-500/[0.07] to-violet-500/[0.06] p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200"><LockKeyhole size={14} /> Privacy note</div>
            <p className="mt-2 text-[11px] leading-5 text-slate-400">Your prompts and images are stored in this browser using IndexedDB. They remain after refreshes, but clearing browser data can erase them. Image generation requests go to the configured AI provider. Avoid sending sensitive or confidential photos or prompts.</p>
          </div>
          <div className="mt-5 px-1">
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-600">MVP status</p>
            <div className="mt-3 space-y-3">
              {[["Studio interface","Ready"],["Secure server route","Ready"],["Browser image library","Ready"],["Cloud sync / accounts","Later"]].map(([label, status]) => <div key={label} className="flex items-center justify-between text-[11px]"><span className="text-slate-500">{label}</span><span className={status === "Ready" ? "text-emerald-300" : "text-amber-300"}>{status}</span></div>)}
            </div>
          </div>
        </aside>
      </div>
      <footer className="relative z-10 border-t border-white/[0.07] px-4 py-6 text-center text-[10px] tracking-[0.18em] text-slate-600">MURIMAGINE · IMAGINE WITHOUT LIMITS · EARLY ACCESS</footer>
    </main>
  );
}
