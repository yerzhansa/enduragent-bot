type Value = string | number | boolean | null | { readonly [key: string]: Value };
type StatusFunction = "always" | "cancelled" | "failure" | "success";
type Scope = {
  readonly contexts: Readonly<Record<string, Readonly<Record<string, Value>>>>;
  readonly status: Readonly<Record<StatusFunction, boolean>>;
};
type Expression = (scope: Scope) => Value;
type Token = { readonly kind: "operator" | "string" | "name"; readonly text: string };

export type JobRun = {
  readonly result: "success" | "failure" | "cancelled" | "skipped";
  readonly outputs: Readonly<Record<string, string>>;
};
export type GraphJob = { readonly if?: string; readonly needs: readonly string[] };
export type Scenario = {
  readonly github: Readonly<Record<string, string>>;
  readonly inputs: Readonly<Record<string, string>>;
  readonly outcomes?: Readonly<Record<string, Partial<JobRun>>>;
  readonly cancelled?: { readonly when: "during" | "after"; readonly job: string };
};

const TOKEN =
  /\s*(?:(\|\||&&|==|!=|!|\(|\))|'((?:[^']|'')*)'|([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*))/uy;
const STATUS_FUNCTIONS: readonly string[] = ["always", "cancelled", "failure", "success"];

function isStatusFunction(name: string): name is StatusFunction {
  return STATUS_FUNCTIONS.includes(name);
}

function toNumber(value: Value): number {
  return typeof value === "object" && value !== null ? Number.NaN : Number(value);
}

function looselyEqual(left: Value, right: Value): boolean {
  if (typeof left === "string" && typeof right === "string")
    return left.toLowerCase() === right.toLowerCase();
  return toNumber(left) === toNumber(right);
}

function lookUp(path: string, { contexts }: Scope): Value {
  const [root, name, ...keys] = path.split(".");
  if (name === undefined || !Object.hasOwn(contexts, root) || !Object.hasOwn(contexts[root], name))
    throw new Error(`Condition reads ${path}, which this job cannot see`);
  return keys.reduce<Value>(
    (value, key) =>
      typeof value === "object" && value !== null && Object.hasOwn(value, key) ? value[key] : null,
    contexts[root][name],
  );
}

function tokenize(source: string): Token[] {
  const text = /^\s*\$\{\{(.*)\}\}\s*$/su.exec(source)?.[1] ?? source;
  const tokens: Token[] = [];
  let end = 0;
  while (text.slice(end).trim() !== "") {
    TOKEN.lastIndex = end;
    const match = TOKEN.exec(text);
    if (!match) throw new Error(`Unsupported workflow condition: ${source}`);
    end = TOKEN.lastIndex;
    if (match[1] !== undefined) tokens.push({ kind: "operator", text: match[1] });
    else if (match[2] !== undefined)
      tokens.push({ kind: "string", text: match[2].replaceAll("''", "'") });
    else tokens.push({ kind: "name", text: match[3] });
  }
  return tokens;
}

function parseCondition(source: string): { evaluate: Expression; checksStatus: boolean } {
  const tokens = tokenize(source);
  let checksStatus = false;

  function accept(operator: string): boolean {
    if (tokens[0]?.kind !== "operator" || tokens[0].text !== operator) return false;
    tokens.shift();
    return true;
  }

  function consume(operator: string): void {
    if (!accept(operator)) throw new Error(`Unsupported workflow condition: ${source}`);
  }

  function operand(): Expression {
    if (accept("!")) {
      const negated = operand();
      return (scope) => !negated(scope);
    }
    if (accept("(")) {
      const inner = either();
      consume(")");
      return inner;
    }
    const token = tokens.shift();
    if (token === undefined || token.kind === "operator")
      throw new Error(`Unsupported workflow condition: ${source}`);
    if (token.kind === "string") return () => token.text;
    const name = token.text;
    if (!accept("(")) return (scope) => lookUp(name, scope);
    consume(")");
    if (!isStatusFunction(name)) throw new Error(`Unsupported workflow function: ${name}`);
    checksStatus = true;
    return (scope) => scope.status[name];
  }

  function comparison(): Expression {
    const left = operand();
    const equal = accept("==");
    if (!equal && !accept("!=")) return left;
    const right = operand();
    return (scope) => looselyEqual(left(scope), right(scope)) === equal;
  }

  function both(): Expression {
    const left = comparison();
    if (!accept("&&")) return left;
    const right = both();
    return (scope) => left(scope) && right(scope);
  }

  function either(): Expression {
    const left = both();
    if (!accept("||")) return left;
    const right = either();
    return (scope) => left(scope) || right(scope);
  }

  const evaluate = either();
  if (tokens.length > 0) throw new Error(`Unsupported workflow condition: ${source}`);
  return { evaluate, checksStatus };
}

export function runJobGraph(
  jobs: Readonly<Record<string, GraphJob>>,
  { github, inputs, outcomes = {}, cancelled }: Scenario,
): ReadonlyMap<string, JobRun> {
  const runs = new Map<string, JobRun>();
  const ancestors = new Map<string, ReadonlySet<string>>();
  const pending = new Map(Object.entries(jobs));
  let runCancelled = false;

  function allows(job: GraphJob, chain: ReadonlySet<string>): boolean {
    const results = [...chain].map((name) => runs.get(name)?.result);
    const success = !runCancelled && results.every((result) => result === "success");
    const failure = !runCancelled && results.includes("failure");
    const needs = Object.fromEntries([...runs].filter(([name]) => job.needs.includes(name)));
    const condition = parseCondition(job.if ?? "success()");
    return (
      (condition.checksStatus || success) &&
      Boolean(
        condition.evaluate({
          contexts: { github, inputs, needs },
          status: { always: true, cancelled: runCancelled, failure, success },
        }),
      )
    );
  }

  while (pending.size > 0) {
    const next = [...pending].find(([, job]) => job.needs.every((need) => runs.has(need)));
    if (!next) throw new Error(`Jobs wait for each other: ${[...pending.keys()].join(", ")}`);
    const [name, job] = next;
    pending.delete(name);
    const chain = new Set(job.needs.flatMap((need) => [need, ...(ancestors.get(need) ?? [])]));
    ancestors.set(name, chain);
    const started = allows(job, chain);
    if (cancelled?.job === name && cancelled.when === "during") runCancelled = true;
    if (!started) runs.set(name, { result: "skipped", outputs: {} });
    else if (runCancelled && !allows(job, chain))
      runs.set(name, { result: "cancelled", outputs: {} });
    else runs.set(name, { result: "success", outputs: {}, ...outcomes[name] });
    if (cancelled?.job === name) runCancelled = true;
  }
  return runs;
}
