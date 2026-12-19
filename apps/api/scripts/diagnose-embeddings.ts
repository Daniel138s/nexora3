import { performance } from "node:perf_hooks";

const TIMEOUT_MS = 15_000;
const baseUrl = process.env.GAPGPT_BASE_URL?.trim() || "https://api.gapgpt.app/v1";
const apiKey = process.env.GAPGPT_API_KEY?.trim();
const selectedModel = process.env.AI_EMBEDDING_MODEL?.trim();

function safeBaseUrl(value: string): string {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "invalid-url";
  }
}

function jsonResponse(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function records(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)));
}

function numericField(source: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

function cosineSimilarity(left: number[], right: number[]): number | null {
  if (left.length === 0 || left.length !== right.length) return null;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  const denominator = Math.sqrt(leftNorm * rightNorm);
  return denominator === 0 ? null : Number((dot / denominator).toFixed(6));
}

async function request(path: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const started = performance.now();
  try {
    const response = await fetch(`${safeBaseUrl(baseUrl)}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${apiKey}`,
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
      signal: controller.signal,
    });
    const text = await response.text();
    return {
      response,
      body: jsonResponse(text),
      elapsedMs: Math.round(performance.now() - started),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const report: Record<string, unknown> = {
    diagnostic: "gapgpt-openai-compatible-embeddings",
    status: "not_run",
    provider: "gapgpt",
    baseUrl: safeBaseUrl(baseUrl),
    apiKeyConfigured: Boolean(apiKey),
    configuredEmbeddingModel: selectedModel || null,
    timeoutMs: TIMEOUT_MS,
    embeddings: {
      routeOptionsProbe: "not_run",
      modelProbe: "not_run",
      dimensions: null,
      latencyMs: null,
      usage: null,
      advertisedMaxInputTokens: null,
      advertisedPricePerMillionUsd: null,
    },
    multilingualProbe: {
      status: "not_run",
      note: "A small synthetic pair can confirm endpoint behavior, but cannot establish Persian retrieval quality. That requires the versioned held-out benchmark and must not be inferred from model names.",
    },
    privacy: "No user memory or other user data is sent. Any embedding request uses only fixed synthetic diagnostic phrases.",
  };

  if (!apiKey) {
    report.reason = "اجرا نشد: GAPGPT_API_KEY پیکربندی نشده است؛ هیچ درخواست شبکه‌ای ارسال نشد و دربارهٔ endpoint، مدل، ابعاد، هزینه یا کیفیت حدسی زده نمی‌شود.";
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  let modelsResult: Awaited<ReturnType<typeof request>> | null = null;
  try {
    modelsResult = await request("/models", { method: "GET" });
    const modelData = records(modelsResult.body?.data).map((item) => ({
      id: typeof item.id === "string" ? item.id : null,
      object: typeof item.object === "string" ? item.object : null,
      ownedBy: typeof item.owned_by === "string" ? item.owned_by : null,
      advertisedMaxInputTokens: numericField(item, ["max_input_tokens", "context_length", "max_tokens"]),
      advertisedDimensions: numericField(item, ["dimensions", "embedding_dimensions"]),
      advertisedPricePerMillionUsd: numericField(item, ["price_per_million_usd", "input_price_per_million_usd"]),
    }));
    report.models = {
      httpStatus: modelsResult.response.status,
      latencyMs: modelsResult.elapsedMs,
      idsAndPublishedMetadata: modelData,
    };
  } catch (error) {
    report.models = { status: "failed", error: error instanceof Error && error.name === "AbortError" ? "timeout" : "request_failed" };
  }

  try {
    const optionsProbe = await request("/embeddings", { method: "OPTIONS" });
    report.embeddings = {
      ...(report.embeddings as Record<string, unknown>),
      routeOptionsProbe: {
        httpStatus: optionsProbe.response.status,
        allowHeader: optionsProbe.response.headers.get("allow"),
        latencyMs: optionsProbe.elapsedMs,
        note: "OPTIONS is a non-billing route-presence hint only; it does not prove that embedding requests are supported.",
      },
    };
  } catch (error) {
    report.embeddings = {
      ...(report.embeddings as Record<string, unknown>),
      routeOptionsProbe: { status: error instanceof Error && error.name === "AbortError" ? "timeout" : "request_failed" },
    };
  }

  if (!selectedModel) {
    report.reason = "اجرا نشد: AI_EMBEDDING_MODEL تنظیم نشده است؛ هیچ مدل انتخاب یا حدس زده نشد و درخواست پولی /embeddings ارسال نشد.";
    report.status = "partial_diagnostic_only";
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  const syntheticInputs = [
    "NEXORA fixed diagnostic phrase: a person prefers quiet mornings.",
    "نمونهٔ تشخیصی ثابت NEXORA: این فرد صبح‌های آرام را ترجیح می‌دهد.",
  ];
  try {
    const result = await request("/embeddings", {
      method: "POST",
      body: JSON.stringify({ model: selectedModel, input: syntheticInputs }),
    });
    const embeddingRows = records(result.body?.data);
    const vectors = embeddingRows.map((item) => Array.isArray(item.embedding)
      ? item.embedding.filter((value): value is number => typeof value === "number" && Number.isFinite(value))
      : []);
    const sameDimensions = vectors.length === syntheticInputs.length
      && vectors[0]!.length > 0
      && vectors.every((vector) => vector.length === vectors[0]!.length);
    const usage = result.body?.usage && typeof result.body.usage === "object" && !Array.isArray(result.body.usage)
      ? result.body.usage as Record<string, unknown>
      : null;
    const modelRecords = records(modelsResult?.body?.data);
    const selectedMetadata = modelRecords.find((item) => item.id === selectedModel) ?? {};
    const similarity = sameDimensions ? cosineSimilarity(vectors[0]!, vectors[1]!) : null;
    const embeddingReport = {
      requestHttpStatus: result.response.status,
      supported: result.response.ok && sameDimensions,
      model: selectedModel,
      latencyMs: result.elapsedMs,
      dimensions: sameDimensions ? vectors[0]!.length : null,
      usage: usage ? {
        promptTokens: typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : null,
        totalTokens: typeof usage.total_tokens === "number" ? usage.total_tokens : null,
      } : null,
      advertisedMaxInputTokens: numericField(selectedMetadata, ["max_input_tokens", "context_length", "max_tokens"]),
      advertisedPricePerMillionUsd: numericField(selectedMetadata, ["price_per_million_usd", "input_price_per_million_usd"]),
      multilingualProbe: {
        syntheticFaEnPairCosineSimilarity: similarity,
        interpretation: "plumbing signal only; not a Persian-quality claim",
      },
    };
    report.embeddings = { ...(report.embeddings as Record<string, unknown>), modelProbe: embeddingReport };
    report.status = result.response.ok && sameDimensions ? "probe_completed" : "probe_failed";
    report.multilingualProbe = embeddingReport.multilingualProbe;
  } catch (error) {
    report.status = "probe_failed";
    report.embeddings = {
      ...(report.embeddings as Record<string, unknown>),
      modelProbe: { status: error instanceof Error && error.name === "AbortError" ? "timeout" : "request_failed" },
    };
  }

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main().catch(() => {
  process.stdout.write(`${JSON.stringify({
    diagnostic: "gapgpt-openai-compatible-embeddings",
    status: "failed_without_sensitive_details",
    reason: "اجرای تشخیص ناموفق بود؛ متن پاسخ provider، کلید API و محتوای درخواست چاپ نشد.",
  }, null, 2)}\n`);
  process.exitCode = 1;
});
