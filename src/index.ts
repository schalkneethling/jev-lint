/**
 * What a config file imports:
 *
 *   import { defineConfig } from "@schalkneethling/semantic-lint";
 *
 * `defineConfig` covers a config that switches rules on and off and adds declarative rules. A full rule of
 * your own is built with `defineCodeRule` or `defineRule`, and asks its questions with `noul` (a yes or no)
 * and `choice` (one of several named options), which are TypeSafe's and are passed on here so that a
 * config file needs one import.
 */
export { choice, noul } from "@typesafe-ai/sdk";
export { defineConfig, type Config, type CustomRule, type CustomRuleSource } from "./config.ts";
export { defineCodeRule, defineRule, type AnyRule, type Assessment, type Candidate, type Rule, type RuleQuestions, type Thresholds } from "./engine/types.ts";
