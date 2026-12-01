import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 60;

type AspectRatio = "square" | "portrait" | "landscape" | "tall";

const dimensions: Record<AspectRatio, { width: number; height: number }> = {
  square: { width: 1024, height: 1024 },
  portrait: { width: 832, height: 1216 },
  landscape: { width: 1216, height: 832 },
  tall: { width: 768, height: 1344 },
};

const aspectGuidance: Record<AspectRatio, string> = {
  square: "Compose the image in a balanced square composition.",
  portrait: "Compose the subject vertically, with a portrait-oriented composition.",
  landscape: "Compose the scene horizontally, with a wide landscape composition.",
  tall: "Compose the subject in a tall, vertical composition.",
};

// Best-effort per-instance limiter. For a public launch, replace with a shared
// store (e.g. Redis/Upstash) and authenticated per-user quotas.
const hits = new Map<string, number[]>();
function isRateLimited(key: string) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((time) => now - time < 60_000);
  const limit = Math.max(1, Math.min(10, Number(process.env.GENERATION_RATE_LIMIT) || 3));
  if (recent.length >= limit) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 500) {
    for (const [k, values] of hits) {
      if (values.every((time) => now - time >= 60_000)) hits.delete(k);
    }
  }
  return false;
}

export async function POST(request: NextRequest) {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;

  if (!accountId || !apiToken) {
    return NextResponse.json(
      { error: "Cloudflare image generation is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to your server environment." },
      { status: 503 },
    );
  }

  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const key = forwarded || "local";
  if (isRateLimited(key)) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a minute before generating again." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Please send a valid request." }, { status: 400 });
  }

  const data = body as { prompt?: unknown; aspectRatio?: unknown };
  const prompt = typeof data.prompt === "string" ? data.prompt.trim() : "";
  const aspectRatio = typeof data.aspectRatio === "string" ? data.aspectRatio as AspectRatio : "square";

  if (!prompt) return NextResponse.json({ error: "Describe the image you want to create." }, { status: 400 });
  if (prompt.length > 1200) {
    return NextResponse.json({ error: "Keep your prompt under 1,200 characters." }, { status: 400 });
  }
  if (!(aspectRatio in aspectGuidance)) {
    return NextResponse.json({ error: "Choose a supported aspect ratio." }, { status: 400 });
  }

  try {
    const model = "@cf/black-forest-labs/flux-2-klein-4b";
    const form = new FormData();
    form.set("prompt", `${prompt}\n\nComposition: ${aspectGuidance[aspectRatio]}`);
    form.set("width", String(dimensions[aspectRatio].width));
    form.set("height", String(dimensions[aspectRatio].height));

    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
        },
        body: form,
        cache: "no-store",
        signal: AbortSignal.timeout(55_000),
      },
    );

    const payload: unknown = await response.json();
    const result = payload as {
      success?: boolean;
      result?: { image?: string };
      errors?: Array<{ message?: string; code?: number }>;
    };

    if (!response.ok || !result.success || !result.result?.image) {
      const providerMessage = result.errors?.map((item) => item.message).filter(Boolean).join("; ") || `Cloudflare returned HTTP ${response.status}`;
      const lower = providerMessage.toLowerCase();
      const quotaExceeded = response.status === 429 || lower.includes("daily free allocation") || lower.includes("neurons");
      const status = quotaExceeded ? 429 : response.status === 401 || response.status === 403 ? 503 : 502;
      const safeMessage = quotaExceeded
        ? "Cloudflare's free daily AI allowance or temporary capacity limit has been reached. No image was generated and no paid fallback was used. Please try again after the allowance resets."
        : status === 503
          ? "Cloudflare rejected the API token. Check that it has Account → Workers AI → Read permission and belongs to the correct account."
          : "Cloudflare couldn't generate this image. Please try again shortly.";
      console.error("Cloudflare Workers AI error:", providerMessage);
      return NextResponse.json({ error: safeMessage }, { status });
    }

    const imageBuffer = Buffer.from(result.result.image, "base64");
    if (imageBuffer.length === 0) {
      throw new Error("Cloudflare returned an empty image.");
    }
    if (imageBuffer.length > 12 * 1024 * 1024) {
      throw new Error("The generated image exceeded the response size limit.");
    }

    return new NextResponse(imageBuffer, {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown provider error";
    console.error("Cloudflare image generation error:", message);
    const timedOut = message.toLowerCase().includes("timeout");
    return NextResponse.json(
      { error: timedOut ? "Image generation took too long. Please try again." : "The image provider couldn't complete this request. Check your Cloudflare configuration and try again." },
      { status: timedOut ? 504 : 502 },
    );
  }
}
