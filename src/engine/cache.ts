import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EntryType, Question, ResultFor } from "@typesafe-ai/sdk";

type Answer = ResultFor<Question>;

/**
 * One JSON file per key in a directory. A missing or unreadable file is a miss, never an error. The
 * directory is made by the first write, so a run that only reads (`--cache-only`) leaves nothing behind in
 * a project that has never been linted.
 */
export class JsonStore<T> {
  readonly #dir: string;
  #made = false;

  constructor(dir: string) {
    this.#dir = dir;
  }

  static hash(parts: unknown): string {
    return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  }

  get(key: string): T | undefined {
    try {
      return JSON.parse(readFileSync(join(this.#dir, `${key}.json`), "utf8"));
    } catch {
      return undefined;
    }
  }

  set(key: string, value: T): void {
    if (!this.#made) mkdirSync(this.#dir, { recursive: true });
    this.#made = true;
    writeFileSync(join(this.#dir, `${key}.json`), JSON.stringify(value));
  }
}

/**
 * Answers are independent per question, so they are cached per (model, state, question).
 * A rerun over unchanged input costs nothing and returns identical results.
 */
export class AnswerCache extends JsonStore<Answer> {
  static key(model: string, state: EntryType, question: Question): string {
    return JsonStore.hash([model, state, question]);
  }
}
