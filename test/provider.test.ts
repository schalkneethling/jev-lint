import assert from "node:assert/strict";
import { test } from "node:test";
import { choice, noul } from "@typesafe-ai/sdk";
import { run } from "../src/engine/run.ts";
import { AnswerCache } from "../src/engine/cache.ts";
import { providers } from "../src/engine/provider.ts";
import { createSnapAsk, SNAP_MODEL } from "../src/engine/subq.ts";
import { defineCodeRule } from "../src/engine/types.ts";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const QUESTIONS = { stale: noul("Is the comment stale?"), kind: choice("What kind of comment is it?", { why: "Gives a reason.", what: "Restates the code." }) };
// The response on https://docs.subq.ai/endpoints/decisions-api/, with this request's question names.
const ANSWERS = {
  stale: { type: "noul", noul: 0.92 },
  kind: { type: "choice", choice: "what", probabilities: { why: 0, what: 1 }, confidence: 1 },
};

const respond = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

test("the snap provider sends the rules' questions as they are, and returns SubQ's answers and token count", async () => {
  const sent: { url: string; init: RequestInit }[] = [];
  const ask = createSnapAsk({
    apiKey: "test-key",
    fetch: async (url, init) => (sent.push({ url: String(url), init: init! }), respond(200, { model: SNAP_MODEL, answers: ANSWERS, usage: { input_tokens: 477, output_tokens: 0 } })),
  });
  const result = await ask({ comment: "// sorts" }, QUESTIONS);

  assert.equal(sent[0]!.url, "https://api.subq.ai/v1/systemone");
  assert.deepEqual(sent[0]!.init.headers, { Authorization: "Bearer test-key", "Content-Type": "application/json" });
  assert.deepEqual(JSON.parse(sent[0]!.init.body as string), {
    model: "subq-snap-1.2",
    state: { comment: "// sorts" },
    questions: {
      stale: { type: "noul", instructions: "Is the comment stale?" },
      kind: { type: "choice", instructions: "What kind of comment is it?", criteria: { why: "Gives a reason.", what: "Restates the code." } },
    },
  });
  assert.deepEqual(result.answers, ANSWERS);
  assert.equal(result.usage.input_tokens, 477);
});

test("the snap provider tries again when SubQ is overloaded or rate limited, and reports any other error in SubQ's words", async () => {
  const statuses = [529, 429, 200];
  const ask = createSnapAsk({ apiKey: "k", backoffMs: 0, fetch: async () => respond(statuses.shift()!, { answers: ANSWERS, usage: { input_tokens: 1 } }) });
  assert.deepEqual((await ask("state", QUESTIONS)).answers, ANSWERS);
  assert.equal(statuses.length, 0);

  const refused = createSnapAsk({ apiKey: "k", fetch: async () => respond(403, { detail: { error_type: "model_not_allowed", message: "This key cannot use subq-snap-1.2." } }) });
  await assert.rejects(refused("state", QUESTIONS), /SubQ answered 403 \(model_not_allowed\): This key cannot use subq-snap-1\.2\./);
});

test("the snap provider refuses a response that leaves a question out, and a missing API key", async () => {
  const partial = createSnapAsk({ apiKey: "k", fetch: async () => respond(200, { answers: { stale: ANSWERS.stale }, usage: { input_tokens: 1 } }) });
  await assert.rejects(partial("state", QUESTIONS), /no answer for: kind/);
  assert.throws(() => createSnapAsk({ apiKey: "" }), /SUBQ_API_KEY/);
});

test("answers are cached per model, so one provider's answer is never read as another's", async () => {
  const rule = defineCodeRule({
    id: "always",
    description: "Reports every function.",
    select: (doc) => doc.functions.map((fn) => ({ loc: fn.loc, data: { name: fn.name } })),
    questions: (ref) => ({ odd: noul(`Is ${ref("name")} odd?`) }),
    assess: ({ odd }) => ({ p: odd.noul, message: "odd" }),
  });
  const cache = new AnswerCache(mkdtempSync(join(tmpdir(), "semantic-lint-providers-")));
  const files = [{ path: "a.ts", source: "export function a() { return 1; }\n" }];
  let calls = 0;
  const ask = async () => (calls++, { answers: { q0: { type: "noul", noul: 0.9 } }, usage: { input_tokens: 1 } }) as never;

  await run(files, { rules: [rule], ask, isolation: "candidate", cache });
  await run(files, { rules: [rule], ask, isolation: "candidate", cache });
  assert.equal(calls, 1);
  await run(files, { rules: [rule], ask, isolation: "candidate", cache, model: SNAP_MODEL });
  assert.equal(calls, 2);
});

test("each provider names a distinct model, and only Jev's is the one the thresholds were set against", () => {
  assert.deepEqual(providers.map(({ id, model, thresholdsTuned }) => [id, model, thresholdsTuned]), [
    ["jev", "jev-1.14.0", true],
    ["snap", "subq-snap-1.2", false],
  ]);
});

test("a cache that is only read makes no directory; the first write makes it", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "semantic-lint-cache-")), "answers");
  const cache = new AnswerCache(dir);
  assert.equal(cache.get("absent"), undefined);
  assert.equal(existsSync(dir), false);

  cache.set("key", { type: "noul", noul: 0.5 } as never);
  assert.deepEqual(cache.get("key"), { type: "noul", noul: 0.5 });
});
