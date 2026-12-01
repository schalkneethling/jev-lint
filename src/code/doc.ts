import type { Loc } from "../engine/types.ts";

/**
 * What the parser gives the rules for one JavaScript or TypeScript file: its functions, tests, comments,
 * guards, ignored errors and boolean names, each as plain text with where it sits. A rule reads these and
 * never a syntax tree, which is why another language needs no new rules.
 *
 * The shapes live apart from the parser (`parse.ts`) because a config file's types reach them
 * (`defineCodeRule`), and nothing a config file imports should bring the parser's own dependencies along.
 */

export interface CodeFunction {
  name: string;
  body: string;
  /** The comment directly above the function (JSDoc, block, or a run of line comments), without its delimiters, or "" when there is none. */
  doc: string;
  /** The parameter list as written, parentheses included. */
  params: string;
  /**
   * Where the function is declared. A method of an object literal is very often a name someone else chose:
   * a Proxy trap, an options callback, a framework hook.
   */
  container: "object" | "class" | "scope";
  /**
   * Whether the body holds anything that could have an effect: a call, `new`, `await`, `yield`, an
   * assignment, an update, or `delete`. A body without one cannot have a side effect, so nothing is asked.
   */
  canAct: boolean;
  /** Whether the function itself, not a function nested in it, returns or yields a value on some path. */
  returnsValue: boolean;
  /** The body is nothing but a `throw`: a stub. */
  stub: boolean;
  /** Declared `async`: it returns a promise whether or not it has a `return`. */
  async: boolean;
  /** `get` or `set` for a property accessor. A setter is named for the property it sets and returns nothing by design. */
  accessor?: "get" | "set";
  loc: Loc;
}

export interface CodeTest {
  title: string;
  body: string;
  /** Titles of the `describe` blocks around the test, outermost first. A title is often only half a sentence without them. */
  suites: string[];
  /** Whether anything in the body looks like an assertion. A parser's call, so that Jev is not asked to find one. */
  hasAssertion: boolean;
  /**
   * Each assertion statement the tree can identify, as written: a statement whose call chain starts at an
   * assertion name. Empty means unknown, not none: `request.get(…).expect(302)` starts at another name.
   */
  assertions: string[];
  /** Every identified assertion sits inside an `if`, so the test passes with none of them run. */
  assertionsAllConditional: boolean;
  /** Every identified assertion compares literals only (`assert.ok(true)`), so the test cannot fail. */
  assertionsAllConstant: boolean;
  loc: Loc;
}

/** A condition whose only consequence is to throw an error with a literal message. */
export interface CodeGuard {
  /** The condition as written, without the surrounding parentheses. */
  condition: string;
  message: string;
  /**
   * Conditions of the `if` statements the guard is nested in, innermost last, each as it must be for the
   * guard to be reached (`!(…)` for an else branch). A message often describes these as much as its own test.
   */
  reachedWhen: string[];
  /**
   * `if` for `if (condition) throw …`. `assert` for `assert(check, "message")` and its kind, where the message
   * is raised when the check fails: `condition` is then the check negated, and `check` is the check as written.
   */
  form: "if" | "assert";
  /** For the `assert` form, the check as written, which must hold for the value to be accepted. */
  check?: string;
  /** Identifies the function the guard is in (or the file's top level), so that only guards of one function are read together. */
  scope: number;
  loc: Loc;
}

export interface CodeComment {
  /** Comment text without its delimiters. Consecutive line comments are joined. */
  text: string;
  /** `doc` is a JSDoc-style block, which documents an API rather than explaining a statement. */
  kind: "line" | "block" | "doc";
  /** The paragraph of code directly below the comment: up to the next blank line or comment. */
  code: string;
  /**
   * The code the comment heads: everything below it up to the next comment at the same level, the end of
   * the block, or `SECTION_LINES` lines. A comment often introduces more than its first paragraph.
   */
  section: string;
  /** The parser could not read the code under the comment: pseudo-code in a cheat sheet, or a syntax it does not know. */
  unparsed: boolean;
  /** The code under the comment opens with a function, method or class: the comment documents a declaration. */
  headsDeclaration: boolean;
  /** The comment's own text parses as code: a commented-out statement, or a bare word used as a label. Neither says anything about the code below. */
  isCode: boolean;
  loc: Loc;
}

/** A catch block that does nothing. `comment` is what the author wrote inside it, if anything. */
export interface CodeEmptyCatch {
  comment: string;
  tried: string;
  /** The comment directly above the statement, where the reason is often written. "" when there is none. */
  commentAbove: string;
  /** The statement before, where a default is often set. Whole statements, not lines: three raw lines of JSX say nothing. */
  before: string;
  /** The statement after, where a fallback often follows. */
  after: string;
  /** `try` for a try/catch statement, `promise` for `.catch(() => {})`. */
  form: "try" | "promise";
  /**
   * Variables the `try` block assigns that are declared outside it. On failure each keeps the value it had,
   * which is the fallback: `let data = "{}"; try { data = read(); } catch {}`.
   */
  keeps: string[];
  loc: Loc;
}

/** A variable whose name reads as a yes/no question (`isReady`, `hasItems`) and whose value is plainly not a boolean. */
export interface CodeBooleanName {
  name: string;
  value: string;
  /** What the value is: `string`, `number`, `object`, `array`, or `ternary` when a branch of a conditional is one of those. */
  holds: string;
  loc: Loc;
}

export interface CodeDoc {
  file: string;
  emptyCatches: CodeEmptyCatch[];
  functions: CodeFunction[];
  tests: CodeTest[];
  comments: CodeComment[];
  /** Every comment in the file, as written, with the line it starts on. Directives to semantic-lint are read from these. */
  rawComments: { text: string; line: number; lastLine: number }[];
  guards: CodeGuard[];
  booleanNames: CodeBooleanName[];
}
