import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 60;

const models = {
  klein: "@cf/black-forest-labs/flux-2-klein-4b",
  phoenix: "@cf/leonardo/phoenix-1.0",
  lucid: "@cf/leonardo/lucid-origin",
} as const;

type ModelKey = keyof typeof models;

const prompts = {
  portrait: "Photorealistic editorial portrait of a 28-year-old South Asian woman, natural pores and fine skin texture, realistic facial proportions, subtle expression, dark hair, elegant charcoal clothing, soft directional window light, medium-format photography, 85mm portrait lens, refined neutral studio background. No retouching, no plastic skin, no text.",
  product: "Luxury product photograph of a single minimal amber glass perfume bottle with a matte black cap, placed on a sculptural pale limestone plinth. Accurate glass refraction, subtle realistic reflections, crisp label-free bottle, soft directional studio light, delicate shadows, warm neutral seamless background, premium beauty campaign, highly realistic materials. No extra objects, no text, no watermark.",
  environment: "Cinematic photorealistic wide view of Karachi waterfront at blue hour, contemporary skyline, Arabian Sea in the foreground, subtle atmospheric haze, warm windows beginning to glow, believable urban architecture, natural color grading, intricate but realistic detail, premium film still composition. No fantasy buildings, no text, no watermark.",
} as const;

type PromptKey = keyof typeof prompts;

const hits = new Map<string, number[]>();
function isRateLimited(key: string) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((time) => now - time < 60_000);
  if (recent.length >= 3) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  return false;
}

function decodeImage(value: string): Buffer {
  const base64 = value.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  return Buffer.from(base64, "base64");
}

export async function POST(request: NextRequest) {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !apiToken) {
    return NextResponse.json({ error: "Cloudflare Workers AI is not configured on the server." }, { status: 503 });
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (isRateLimited(ip)) {
    return NextResponse.json({ error: "Benchmark limit reached. Please wait one minute before running another test." }, { status: 429 });
  }

  let body: { model?: ModelKey; prompt?: PromptKey };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid benchmark request." }, { status: 400 });
  }

  const modelKey = body.model;
  const promptKey = body.prompt;
  if (!modelKey || !(modelKey in models) || !promptKey || !(promptKey in prompts)) {
    return NextResponse.json({ error: "Choose a supported model and benchmark prompt." }, { status: 400 });
  }

  const model = models[modelKey];
  const prompt = prompts[promptKey];
  const startedAt = Date.now();

  try {
    let response: Response;
    if (modelKey === "klein") {
      const form = new FormData();
      form.set("prompt", prompt);
      form.set("width", "1024");
      form.set("height", "1024");
      response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${apiToken}` },
          body: form,
          cache: "no-store",
          signal: AbortSignal.timeout(55_000),
        },
      );
    } else {
      response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            prompt,
            width: 1024,
            height: 1024,
            num_steps: 25,
            seed: 481516,
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(55_000),
        },
      );
    }

    const contentType = response.headers.get("content-type") || "";
    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({})) as {
        errors?: Array<{ message?: string }>;
        error?: string;
      };
      const providerMessage = errorBody.errors?.map((item) => item.message).filter(Boolean).join("; ") || errorBody.error || "";
      const lower = providerMessage.toLowerCase();
      const quota = response.status === 429 || lower.includes("neuron") || lower.includes("daily free allocation");
      const message = quota
        ? "Cloudflare's free AI allowance or temporary capacity limit was reached. No paid fallback was used."
        : response.status === 401 || response.status === 403
          ? "Cloudflare rejected the API token. Check its Workers AI Read permission."
          : "The selected model couldn't complete this test. Try again shortly.";
      console.error("Murimagine benchmark provider error:", model, response.status, providerMessage);
      return NextResponse.json({ error: message }, { status: quota ? 429 : response.status === 401 || response.status === 403 ? 503 : 502 });
    }

    let imageBuffer: Buffer;
    let imageType = modelKey === "klein" ? "image/jpeg" : "image/png";
    if (contentType.startsWith("image/")) {
      imageBuffer = Buffer.from(await response.arrayBuffer());
      imageType = contentType.split(";")[0];
    } else {
      const payload = await response.json() as {
        result?: { image?: string } | string;
        errors?: Array<{ message?: string }>;
      };
      const image = typeof payload.result === "string" ? payload.result : payload.result?.image;
      if (!image) {
        console.error("Murimagine benchmark returned no image:", model, payload.errors);
        return NextResponse.json({ error: "The model returned an unexpected response. No benchmark image was saved." }, { status: 502 });
      }
      imageBuffer = decodeImage(image);
    }

    if (!imageBuffer.length || imageBuffer.length > 15 * 1024 * 1024) {
      return NextResponse.json({ error: "The model returned an empty or oversized image." }, { status: 502 });
    }

    // Copy into a plain ArrayBuffer so the response body satisfies the Web BodyInit type.
    const responseBody = new ArrayBuffer(imageBuffer.length);
    new Uint8Array(responseBody).set(imageBuffer);

    return new NextResponse(responseBody, {
      status: 200,
      headers: {
        "Content-Type": imageType,
        "Cache-Control": "no-store",
        "X-Model-Key": modelKey,
        "X-Generation-Ms": String(Date.now() - startedAt),
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown provider error";
    console.error("Murimagine benchmark error:", model, message);
    const timeout = message.toLowerCase().includes("timeout");
    return NextResponse.json(
      { error: timeout ? "This model took too long to respond. Please try again." : "The model test couldn't be completed. Check the Cloudflare configuration and try again." },
      { status: timeout ? 504 : 502 },
    );
  }
}
