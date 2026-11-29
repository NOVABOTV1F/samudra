import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import rawBrain from "@/lib/brain/raw.json";
import {
  fallbackAnswer,
  matchBrain,
  textToSseStream,
  type BrainRaw,
  type Pathway,
} from "@/lib/brain/engine";

const Body = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(50_000),
      }),
    )
    .min(1)
    .max(24),
  provider: z
    .enum(["brain", "xai", "gemini", "groq", "deepseek", "claude", "v1", "v2", "v3"])
    .optional(),
  systemPrompt: z.string().max(8000).optional(),
});

const DEFAULT_SYSTEM = `You are ZUZUXF_AI / Otak Samudra v1.7.2.
Help with legal tasks. Match user language (default Indonesian). Prefer clear answers.
Prefer single-file HTML for web. Images: Google Images URL only.`;

const brain = rawBrain as BrainRaw;
const pathways: Pathway[] = Array.isArray(brain.pathways) ? brain.pathways : [];

const V1_BASE = (
  process.env.DEEPSEEK_BASE_URL ||
  process.env.FREEMODEL_BASE_URL ||
  "https://api.freemodel.dev/v1"
).replace(/\/$/, "");

const V1_MODELS = [
  "deepseek-v4.1-flash",
  "deepseek-v4-flash-0731",
  "deepseek-flash",
  "auto",
];

const V3_BASE = (
  process.env.CLAUDE_BASE_URL ||
  process.env.CODEX_RELAY_BASE_URL ||
  process.env.DKEY_BASE_URL ||
  "https://dkey.my.id/v1"
).replace(/\/$/, "");

// V3 sekarang pakai dkey (gpt-6-luna) — lebih murah & stabil
const V3_MODELS = [
  "dkey/gpt-6-luna",
  "dkey/deepseek-v4.1-flash",
  "dkey/glm-5.3-flash",
  "dkey/kimi-k3",
  "dkey/gpt-6-astra",
  "dkey/claude-sonnet-5.5",
];

/** Hanya model Groq yang masih aktif (tanpa mixtral decommissioned) */
const GROQ_MODELS = [
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
  "meta-llama/llama-4-scout-17b-16e-instruct",
  "qwen/qwen3-32b",
  "gemma2-9b-it",
];

function envKey(names: string[]): string {
  for (const n of names) {
    try {
      let v = (process.env as Record<string, string | undefined>)[n];
      if (!v) continue;
      v = v.trim().replace(/^["']|["']$/g, "");
      if (v) return v;
    } catch {
      /* */
    }
  }
  return "";
}

function v1Key() {
  return envKey(["FREEMODEL_API_KEY", "DEEPSEEK_API_KEY", "FM_API_KEY"]);
}

function v3Key() {
  return envKey(["FREEMODELV3", "API_KEY", "DKEY_API_KEY", "CODEX_RELAY_KEY", "CODEX_RELAY_API_KEY", "FREEMODELCLAUDE"]);
}

type StreamResult =
  | { ok: true; response: Response }
  | { ok: false; status: number; body: string };

async function openaiChatStream(
  base: string,
  key: string,
  model: string,
  system: string,
  messages: { role: string; content: string }[],
  signal: AbortSignal | null | undefined,
  tag: string,
): Promise<StreamResult> {
  try {
    const upstream = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        model,
        stream: true,
        messages: [{ role: "system", content: system }, ...messages],
      }),
      signal: signal ?? undefined,
    });
    if (upstream.ok && upstream.body) {
      return {
        ok: true,
        response: new Response(upstream.body, {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
          },
        }),
      };
    }
    const body = await upstream.text().catch(() => "");
    return { ok: false, status: upstream.status, body };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, status: 502, body: msg };
  }
}

function isInvalidKey(status: number, body: string) {
  return status === 401 || status === 403 || /invalid.?api.?key|incorrect api key|unauthorized/i.test(body);
}
function isQuota(body: string) {
  return /insufficient|quota|balance|billing|payment|credits?/i.test(body);
}

function explainUpstream(tag: string, status: number, body: string) {
  if (isInvalidKey(status, body)) {
    return `${tag}: API key ditolak. Pastikan FREEMODELV3 atau API_KEY = token dkey.my.id, lengkap, tanpa spasi, lalu Deploy ulang.`;
  }
  if (isQuota(body)) {
    return `${tag}: kuota/saldo provider habis. Cek balance di dashboard.`;
  }
  if (status === 404 || /model_not_found|does not exist|not found|decommissioned/i.test(body)) {
    return `${tag}: model tidak tersedia / sudah dihapus provider.`;
  }
  if (status === 429 || /rate.?limit/i.test(body)) {
    return `${tag}: rate limit. Tunggu sebentar.`;
  }
  return `${tag} gagal (${status}): ${body || "tanpa detail"}`;
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let json: unknown;
        try {
          json = await request.json();
        } catch {
          return Response.json({ error: "Isi tidak valid." }, { status: 400 });
        }
        const parsed = Body.safeParse(json);
        if (!parsed.success) {
          return Response.json({ error: "Percakapan terlalu panjang." }, { status: 400 });
        }
        const system = parsed.data.systemPrompt?.trim() || DEFAULT_SYSTEM;
        const messages = parsed.data.messages
          .filter((m) => m.content.trim().length > 0)
          .slice(-16)
          .map((m) => ({ role: m.role, content: m.content.slice(0, 12000) }));
        if (!messages.length) {
          return Response.json({ error: "Tulis pesan dulu." }, { status: 400 });
        }

        const lastUser = [...messages].reverse().find((m) => m.role === "user");
        const query = lastUser?.content ?? "";
        let want = parsed.data.provider;
        if (want === "v1") want = "deepseek";
        if (want === "v2") want = "groq";
        if (want === "v3") want = "claude";

        const k1 = v1Key();
        const k3 = v3Key();
        const groqKey = envKey(["GROQ_API_KEY"]);

        if (want === "deepseek" || want === "xai") {
          if (!k1) {
            return Response.json(
              { error: "V1: set FREEMODEL_API_KEY di Cloudflare (Secret)." },
              { status: 503 },
            );
          }
          const preferred = (process.env.DEEPSEEK_MODEL || "").trim();
          const list = preferred
            ? [preferred, ...V1_MODELS.filter((m) => m !== preferred)]
            : V1_MODELS;
          let last: StreamResult | null = null;
          for (const base of [V1_BASE, "https://api.freemodel.dev/v1", "https://freemodel.in/v1"]) {
            for (const model of list) {
              const res = await openaiChatStream(
                base,
                k1,
                model,
                system,
                messages,
                request.signal,
                "deepseek",
              );
              if (res.ok) return res.response;
              last = res;
              if (!res.ok && isInvalidKey(res.status, res.body)) {
                return Response.json(
                  { error: explainUpstream("V1", res.status, res.body) },
                  { status: 502 },
                );
              }
              if (!res.ok && isQuota(res.body)) {
                return Response.json(
                  { error: explainUpstream("V1", res.status, res.body) },
                  { status: 402 },
                );
              }
            }
          }
          return Response.json(
            {
              error: explainUpstream(
                "V1",
                last && !last.ok ? last.status : 502,
                last && !last.ok ? last.body : "",
              ),
            },
            { status: 502 },
          );
        }

        if (want === "claude") {
          if (!k3) {
            return Response.json(
              {
                error:
                  "V3: set secret FREEMODELV3 atau API_KEY = token dari dkey.my.id → Deploy.",
              },
              { status: 503 },
            );
          }

          const preferred = (
            process.env.CLAUDE_MODEL ||
            process.env.V3_MODEL ||
            process.env.MODEL ||
            "dkey/gpt-6-luna"
          ).trim();
          const list = preferred
            ? [preferred, ...V3_MODELS.filter((m) => m !== preferred)]
            : V3_MODELS;

          let last: StreamResult | null = null;

          for (const base of [V3_BASE, "https://dkey.my.id/v1"]) {
            for (const model of list) {
              const res = await openaiChatStream(
                base,
                k3,
                model,
                system,
                messages,
                request.signal,
                "claude",
              );
              if (res.ok) return res.response;
              last = res;
              if (!res.ok && isInvalidKey(res.status, res.body)) {
                return Response.json(
                  { error: explainUpstream("V3", res.status, res.body) },
                  { status: 502 },
                );
              }
              if (!res.ok && isQuota(res.body)) {
                return Response.json(
                  { error: explainUpstream("V3", res.status, res.body) },
                  { status: 402 },
                );
              }
            }
          }

          return Response.json(
            {
              error: explainUpstream(
                "V3",
                last && !last.ok ? last.status : 502,
                last && !last.ok ? last.body : "",
              ),
            },
            { status: 502 },
          );
        }

        if (want === "groq") {
          if (!groqKey) {
            return Response.json({ error: "V2: set GROQ_API_KEY di Cloudflare." }, { status: 503 });
          }
          const preferred = (process.env.GROQ_MODEL || "").trim();
          const list = preferred
            ? [preferred, ...GROQ_MODELS.filter((m) => m !== preferred)]
            : GROQ_MODELS;

          let last = "";
          for (const model of list) {
            try {
              const upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${groqKey}`,
                },
                body: JSON.stringify({
                  model,
                  stream: true,
                  messages: [{ role: "system", content: system }, ...messages],
                }),
                signal: request.signal,
              });
              if (upstream.ok && upstream.body) {
                return new Response(upstream.body, {
                  status: 200,
                  headers: {
                    "Content-Type": "text/event-stream; charset=utf-8",
                    "Cache-Control": "no-cache, no-transform",
                    Connection: "keep-alive",
                  },
                });
              }
              last = await upstream.text().catch(() => "");
              if (isInvalidKey(upstream.status, last)) {
                return Response.json(
                  { error: explainUpstream("V2", upstream.status, last) },
                  { status: 502 },
                );
              }
            } catch (e: unknown) {
              last = e instanceof Error ? e.message : String(e);
            }
          }
          return Response.json(
            { error: explainUpstream("V2", 502, last) },
            { status: 502 },
          );
        }

        // brain / default: local pathways first, optional cloud fallback
        const hit = matchBrain(pathways, query);
        if (hit) {
          return textToSseStream(hit.answer.replaceAll("{{query}}", query));
        }

        // optional cloud fallbacks if keys exist
        if (k3) {
          const res = await openaiChatStream(
            V3_BASE,
            k3,
            "dkey/gpt-6-luna",
            system,
            messages,
            request.signal,
            "claude",
          );
          if (res.ok) return res.response;
        }
        if (k1) {
          const res = await openaiChatStream(
            V1_BASE,
            k1,
            V1_MODELS[0],
            system,
            messages,
            request.signal,
            "deepseek",
          );
          if (res.ok) return res.response;
        }
        if (groqKey) {
          try {
            const upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${groqKey}`,
              },
              body: JSON.stringify({
                model: GROQ_MODELS[0],
                stream: true,
                messages: [{ role: "system", content: system }, ...messages],
              }),
              signal: request.signal,
            });
            if (upstream.ok && upstream.body) {
              return new Response(upstream.body, {
                status: 200,
                headers: {
                  "Content-Type": "text/event-stream; charset=utf-8",
                  "Cache-Control": "no-cache, no-transform",
                  Connection: "keep-alive",
                },
              });
            }
          } catch {
            /* */
          }
        }

        const fb = fallbackAnswer(query);
        return textToSseStream(fb);
      },
    },
  },
});
