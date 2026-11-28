import type { Ask } from "./client.ts";

// Pinned for the same reason Jev is: an answer is cached per model version.
export const SNAP_MODEL = "subq-snap-1.2";

// SubQ's Decisions API: https://docs.subq.ai/endpoints/decisions-api/
// It takes the request TypeSafe's does (`model`, `state`, and named questions that each have `type`,
// `instructions` and `criteria`) and answers in the same form (`answers` by question name, and `usage`), so
// the questions the rules build are sent as they are. SubQ publishes no SDK; this is the whole client.
const ENDPOINT = "https://api.subq.ai/v1/systemone";
const TIMEOUT_MS = 30_000;
// 429 is a rate limit, 503 is "temporarily unavailable" and 529 is "overloaded; back off and retry".
const RETRIED = new Set([429, 503, 529]);
const ATTEMPTS = 4;

interface SnapOptions {
  apiKey?: string;
  /** Replaced in tests. */
  fetch?: typeof fetch;
  /** Milliseconds before the second attempt; doubled for each one after. Replaced in tests. */
  backoffMs?: number;
}

/** SubQ reports an error as `{ "detail": { "error_type", "message" } }`. */
function describe(status: number, body: unknown): string {
  const detail = (body as { detail?: { error_type?: unknown; message?: unknown } } | null)?.detail;
  return detail?.message ? `SubQ answered ${status} (${String(detail.error_type)}): ${String(detail.message)}` : `SubQ answered ${status}.`;
}

export function createSnapAsk(options: SnapOptions = {}): Ask {
  const { apiKey = process.env.SUBQ_API_KEY, fetch: send = fetch, backoffMs = 1000 } = options;
  if (!apiKey) throw new Error("The snap provider reads its API key from the SUBQ_API_KEY environment variable, which is not set.");

  return async (state, questions) => {
    for (let attempt = 1; ; attempt++) {
      const response = await send(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: SNAP_MODEL, state, questions }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (RETRIED.has(response.status) && attempt < ATTEMPTS) {
        await new Promise((done) => setTimeout(done, backoffMs * 2 ** (attempt - 1)));
        continue;
      }
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(describe(response.status, body));

      const { answers, usage } = (body ?? {}) as { answers?: Record<string, unknown>; usage?: { input_tokens?: number } };
      const unanswered = Object.keys(questions).filter((name) => typeof (answers?.[name] as { type?: unknown } | undefined)?.type !== "string");
      // A missing answer would otherwise surface far from here, as a rule reading a field of `undefined`.
      if (unanswered.length > 0) throw new Error(`SubQ's response has no answer for: ${unanswered.join(", ")}.`);
      return { answers, usage: { input_tokens: usage?.input_tokens ?? 0 } } as Awaited<ReturnType<Ask>>;
    }
  };
}
