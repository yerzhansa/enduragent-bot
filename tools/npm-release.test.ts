import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acceptedReceipt,
  manifest,
  promoteLatest,
  publishResponse,
  restore,
  runNpmRelease,
  validateArtifact,
  validateInvocation,
  validatePolicies,
  validateRun,
  validateSource,
  verifyArchives,
  verifyPolicy,
} from "./npm-release.js";

const repository = "yerzhansa/enduragent-bot";
const version = "1998.8.7";
const tag = `cycling-coach@${version}`;
const source = "a".repeat(40);
const preparation = { runId: "456", attempt: "2", workflowCommit: "b".repeat(40) };
const publisher = { runId: "789", attempt: "1", workflowCommit: "c".repeat(40) };
const coordinator = { runId: "123", attempt: "1", workflowCommit: source };
const reservationSha = "d".repeat(40);
const catalog = {
  releaseGroupId: source,
  revision: 1,
  digest: "0".repeat(64),
};
const policyRevision = "1998-08-07T00:00:00Z";
const tagPolicy = (extra: Record<string, unknown> = {}) => ({
  id: 1,
  updated_at: policyRevision,
  target: "tag",
  enforcement: "active",
  bypass_actors: [],
  rules: [{ type: "update" }, { type: "deletion" }],
  conditions: {
    ref_name: {
      include: ["refs/tags/npm-stage/**", "refs/tags/npm-stage-attempt/**"],
      exclude: [],
    },
  },
  ...extra,
});
const json = (value: unknown) => `${JSON.stringify(value)}\n`;
const sha = (value: string | Buffer, algorithm = "sha256") =>
  createHash(algorithm).update(value).digest("hex");
const routes = new Map<string, unknown>();
const requests: { path: string; method: string; body?: unknown }[] = [];
const mutations = new Map<string, unknown>();
const publicFiles = new Map<string, Uint8Array<ArrayBuffer> | string>();
type Failure = "network" | "timeout" | "body" | number;
const failures = new Map<string, Failure[]>();
const signals: unknown[] = [];
type PackageName = "cycling-coach" | "enduragent";
let binaries: string;
let directory: string;
let release: ReturnType<typeof manifest>;
let reservation: {
  manifest: ReturnType<typeof manifest>;
  artifactId: string;
  artifactDigest: string;
  sha: string;
};

function workflowRun(invocation: typeof preparation, workflow: string, event: string) {
  return {
    id: Number(invocation.runId),
    run_attempt: Number(invocation.attempt),
    head_sha: invocation.workflowCommit,
    head_branch: "main",
    path: `.github/workflows/${workflow}`,
    event,
    repository: { full_name: repository },
    head_repository: { full_name: repository },
  };
}

function installRun(invocation: typeof preparation, workflow: string, event: string, job: string) {
  const path = `actions/runs/${invocation.runId}/attempts/${invocation.attempt}`;
  routes.set(path, workflowRun(invocation, workflow, event));
  routes.set(`${path}/jobs?per_page=100&page=1`, {
    jobs: [{ name: job, status: "completed", conclusion: "success" }],
  });
}

function installAttempt(name: PackageName = "cycling-coach", owner = publisher) {
  const attempt = { reservation: reservationSha, name, publisher: owner };
  const attemptName = `npm-stage-attempt/${tag}/${name}`;
  const id = (name === "cycling-coach" ? "e" : "f").repeat(40);
  routes.set(`git/ref/tags/${attemptName}`, { object: { type: "tag", sha: id } });
  routes.set(`git/tags/${id}`, {
    tag: attemptName,
    object: { type: "commit", sha: owner.workflowCommit },
    message: json(attempt),
  });
  return attempt;
}

function zip(name: string, folder: string, files: string[]) {
  const path = join(directory, name);
  execFileSync("zip", ["-q", path, ...files], { cwd: folder });
  return path;
}

function receiptRoute(name: PackageName) {
  const receipt = `npm-publish-receipt-${preparation.runId}-${preparation.attempt}-${name}-${publisher.runId}-${publisher.attempt}`;
  return {
    receipt,
    path: `actions/runs/${publisher.runId}/artifacts?name=${receipt}&per_page=100`,
  };
}

function installReceipt(
  name: PackageName = "cycling-coach",
  receipt: Record<string, unknown> = {},
  artifact: Record<string, unknown> = {},
) {
  const attempt = installAttempt(name);
  const route = receiptRoute(name);
  const id = name === "cycling-coach" ? 901 : 902;
  const folder = join(directory, `receipt-${name}`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "receipt.json"),
    json({
      status: "accepted",
      reservation: reservationSha,
      name,
      publisher,
      manifestSha256: sha(json(release)),
      ...receipt,
    }),
  );
  const path = zip(`receipt-${id}.zip`, folder, ["receipt.json"]);
  const entry = {
    id,
    name: route.receipt,
    expired: false,
    workflow_run: { id: Number(publisher.runId), head_sha: publisher.workflowCommit },
    digest: `sha256:${sha(readFileSync(path))}`,
    ...artifact,
  };
  routes.set(route.path, { artifacts: [entry] });
  return attempt;
}

function publicMetadata(name: PackageName) {
  const archive = release.archives.find((entry) => entry.name === name)!;
  return {
    name,
    version,
    dist: {
      integrity: `sha512-${Buffer.from(archive.sha512, "hex").toString("base64")}`,
      tarball: `https://registry.npmjs.org/${name}/-/${archive.filename}`,
      attestations: {
        url: `https://registry.npmjs.org/-/npm/v1/attestations/${name}@${version}`,
      },
    },
  };
}

function installViews(views: Record<string, string>) {
  writeFileSync(join(directory, "npm-views.json"), json(views));
}

function recorded(file: string): unknown[] {
  const path = join(directory, file);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

const npmCalls = () => recorded("npm-calls");

function fail(failure: Failure): Response {
  if (failure === "network") throw new TypeError("fetch failed");
  if (failure === "timeout") throw new DOMException("The operation timed out", "TimeoutError");
  if (failure !== "body") return new Response("{}", { status: failure });
  const cut = new ReadableStream({ start: (body) => body.error(new TypeError("terminated")) });
  return new Response(cut);
}

function skipWaits(during: () => void = () => undefined): number[] {
  const waits: number[] = [];
  vi.stubGlobal("setTimeout", (done: () => void, delay: number) => {
    waits.push(delay);
    during();
    queueMicrotask(done);
  });
  return waits;
}

const requestsTo = (path: string) => requests.filter((request) => request.path === path);

const viewOf = (spec: string) => [
  "view",
  spec,
  "--json",
  "--registry=https://registry.npmjs.org/",
];

beforeAll(() => {
  binaries = mkdtempSync(join(tmpdir(), "npm-release-binaries-"));
  for (const [name, body] of Object.entries({
    gh: `const {appendFileSync, existsSync, readFileSync, rmSync} = require('node:fs');
const id = /\\/(900|901|902)\\/zip$/.exec(process.argv[3] ?? '')?.[1];
if (!id) throw new Error('Unexpected fake GitHub command');
appendFileSync(process.env.FAKE_DIRECTORY + '/gh-calls', id + '\\n');
const broken = process.env.FAKE_DIRECTORY + '/gh-fails-once';
if (existsSync(broken)) {
  rmSync(broken);
  process.exit(1);
}
process.stdout.write(readFileSync(id === '900' ? process.env.FAKE_ARTIFACT_ZIP : process.env.FAKE_DIRECTORY + '/receipt-' + id + '.zip'));`,
    npm: `const {appendFileSync, existsSync, readFileSync} = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_DIRECTORY + '/npm-calls', JSON.stringify(args) + '\\n');
const views = process.env.FAKE_DIRECTORY + '/npm-views.json';
const view = existsSync(views) ? JSON.parse(readFileSync(views, 'utf8'))[args[1]] : undefined;
if (args[0] !== 'view' || view === undefined) {
  process.stdout.write('{"error":{"code":"E404"}}');
  process.exit(1);
}
process.stdout.write(view);`,
    pnpm: `if (process.argv[2] !== 'verify-npm-provenance') throw new Error('Unexpected fake pnpm command');`,
  }))
    writeFileSync(join(binaries, name), `#!/usr/bin/env node\n${body}\n`, { mode: 0o755 });
});

afterAll(() => {
  rmSync(binaries, { recursive: true, force: true });
});

function installRelease(version: string) {
  const tag = `cycling-coach@${version}`;
  const archives = (["cycling-coach", "enduragent"] as const).map((name) => {
    const folder = join(directory, name);
    mkdirSync(join(folder, "package"), { recursive: true });
    writeFileSync(
      join(folder, "package/package.json"),
      json({
        name,
        version,
        repository: {
          type: "git",
          url: `git+https://github.com/${repository}.git`,
          directory: "packages/cycling-coach",
        },
      }),
    );
    const filename = `${name}-${version}.tgz`;
    execFileSync("tar", ["-czf", join(directory, filename), "package/package.json"], {
      cwd: folder,
    });
    const bytes = readFileSync(join(directory, filename));
    return { name, filename, size: bytes.length, sha512: sha(bytes, "sha512") };
  });
  release = manifest({
    schema: 2,
    tag,
    version,
    sourceCommit: source,
    catalog,
    coordinator,
    preparation,
    archives,
  });
  writeFileSync(join(directory, "release-manifest.json"), json(release));
  const artifactZip = zip(`prepared-${version}.zip`, directory, [
    "release-manifest.json",
    ...archives.map((archive) => archive.filename),
  ]);
  reservation = {
    manifest: release,
    artifactId: "900",
    artifactDigest: sha(readFileSync(artifactZip)),
    sha: reservationSha,
  };
  routes.set(`git/ref/tags/npm-stage/${tag}`, { object: { type: "tag", sha: reservationSha } });
  routes.set(`git/tags/${reservationSha}`, {
    tag: `npm-stage/${tag}`,
    object: { type: "commit", sha: source },
    message: json(reservation),
  });
  routes.set(`git/ref/tags/${tag}`, { object: { type: "commit", sha: source } });
  routes.set("branches/main", { protected: true, commit: { sha: publisher.workflowCommit } });
  for (const ancestor of [source, preparation.workflowCommit])
    routes.set(`compare/${ancestor}...${publisher.workflowCommit}`, {
      status: "ahead",
      base_commit: { sha: ancestor },
      merge_base_commit: { sha: ancestor },
    });
  routes.set(`contents/packages/cycling-coach/package.json?ref=${source}`, {
    type: "file",
    encoding: "base64",
    content: Buffer.from(json({ name: "cycling-coach", version })).toString("base64"),
  });
  routes.set("actions/artifacts/900", {
    id: 900,
    expired: false,
    name: `npm-release-${preparation.runId}-${preparation.attempt}-cycling-coach`,
    digest: `sha256:${reservation.artifactDigest}`,
    workflow_run: { id: Number(preparation.runId), head_sha: preparation.workflowCommit },
  });
  vi.stubEnv("RELEASE_TAG", tag);
  vi.stubEnv("FAKE_ARTIFACT_ZIP", artifactZip);
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "npm-release-contract-"));
  routes.clear();
  requests.length = 0;
  mutations.clear();
  publicFiles.clear();
  failures.clear();
  signals.length = 0;
  installRelease(version);
  installRun(coordinator, "version-pr.yml", "push", "package-coordinator");
  installRun(preparation, "release.yml", "workflow_dispatch", "smoke");
  installRun(publisher, "release.yml", "workflow_dispatch", "primary-intent");
  for (const name of ["npm-production", "npm-stage"]) {
    routes.set(`environments/${name}`, {
      can_admins_bypass: false,
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    });
    routes.set(`environments/${name}/deployment-branch-policies`, {
      branch_policies: [{ name: "main", type: "branch" }],
    });
  }
  routes.set("rulesets/1", tagPolicy());
  vi.stubEnv("RESERVATION_RULESET_ID", "1");
  vi.stubEnv("RESERVATION_RULESET_UPDATED_AT", policyRevision);
  vi.stubEnv("GH_TOKEN", "fixture-github-token");
  vi.stubEnv("GITHUB_REPOSITORY", repository);
  vi.stubEnv("GITHUB_REF", "refs/heads/main");
  vi.stubEnv("GITHUB_EVENT_NAME", "workflow_dispatch");
  vi.stubEnv("GITHUB_SHA", publisher.workflowCommit);
  vi.stubEnv("GITHUB_RUN_ID", publisher.runId);
  vi.stubEnv("GITHUB_RUN_ATTEMPT", publisher.attempt);
  vi.stubEnv("GITHUB_OUTPUT", join(directory, "output"));
  vi.stubEnv("RELEASE_PACKAGE", "cycling-coach");
  vi.stubEnv("RUNNER_TEMP", directory);
  vi.stubEnv("FAKE_DIRECTORY", directory);
  vi.stubEnv("PATH", `${binaries}:${process.env.PATH}`);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      const publicFile = publicFiles.get(url.href);
      if (publicFile !== undefined) return new Response(publicFile);
      expect(url.origin).toBe("https://api.github.com");
      const path = `${url.pathname.replace(`/repos/${repository}/`, "")}${url.search}`;
      const method = options?.method ?? "GET";
      requests.push({
        path,
        method,
        ...(typeof options?.body === "string" ? { body: JSON.parse(options.body) } : {}),
      });
      expect(new Headers(options?.headers).get("authorization")).toBe(
        "Bearer fixture-github-token",
      );
      signals.push(options?.signal);
      const failure = failures.get(path)?.shift();
      if (failure !== undefined) return fail(failure);
      if (method !== "GET") {
        if (!mutations.has(path)) throw new Error("Unexpected GitHub mutation in fixture");
        return new Response(json(mutations.get(path)), { status: 201 });
      }
      return new Response(routes.has(path) ? json(routes.get(path)) : "{}", {
        status: routes.has(path) ? 200 : 404,
      });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true, force: true });
});

describe("protected workflow and source identities", () => {
  it("checks distinct workflow and source commits through protected main without git credentials", async () => {
    await expect(validateSource(release)).resolves.toBeUndefined();
    expect(
      requests.some((request) => request.path.includes(`compare/${preparation.workflowCommit}`)),
    ).toBe(true);
    expect(requests.some((request) => request.path.endsWith(`?ref=${source}`))).toBe(true);
  });

  it("rejects a coordinator for another source before accepting its manifest", () => {
    expect(() =>
      manifest({
        ...release,
        sourceCommit: publisher.workflowCommit,
        catalog: { ...catalog, releaseGroupId: publisher.workflowCommit },
      }),
    ).toThrow("Coordinator");
  });

  it("requires schema 2 catalog identity bound to the source commit", () => {
    expect(() => manifest({ ...release, schema: 1 })).toThrow("Unsupported release manifest");
    const { catalog: _omitted, ...withoutCatalog } = release;
    expect(() => manifest(withoutCatalog)).toThrow("Missing catalog");
    expect(() =>
      manifest({
        ...release,
        catalog: { ...catalog, releaseGroupId: publisher.workflowCommit },
      }),
    ).toThrow("Catalog does not bind the source commit");
  });

  it.each(["head_sha", "head_branch", "path", "event", "id", "run_attempt"])(
    "rejects mismatched run field %s",
    (key) => {
      expect(() =>
        validateRun(
          { ...workflowRun(publisher, "release.yml", "workflow_dispatch"), [key]: "wrong" },
          publisher,
          "release.yml",
          "workflow_dispatch",
        ),
      ).toThrow("identity mismatch");
    },
  );

  it.each([
    [
      "branches/main",
      { protected: false, commit: { sha: publisher.workflowCommit } },
      "protected main",
    ],
    [
      `git/ref/tags/${tag}`,
      { object: { type: "commit", sha: preparation.workflowCommit } },
      "tag changed",
    ],
    [
      `compare/${source}...${publisher.workflowCommit}`,
      { status: "diverged", base_commit: { sha: source }, merge_base_commit: { sha: source } },
      "ancestor",
    ],
  ])("rejects source boundary drift at %s", async (path, value, message) => {
    routes.set(String(path), value);
    await expect(validateSource(release)).rejects.toThrow(String(message));
  });

  it("peels annotated release tags", async () => {
    routes.set(`git/ref/tags/${tag}`, { object: { type: "tag", sha: "f".repeat(40) } });
    routes.set(`git/tags/${"f".repeat(40)}`, { object: { type: "commit", sha: source } });
    await expect(validateSource(release)).resolves.toBeUndefined();
  });

  it("waits for the exact dispatching coordinator job to finish", async () => {
    vi.useFakeTimers();
    const path = "actions/runs/123/attempts/1/jobs?per_page=100&page=1";
    routes.set(path, {
      jobs: [{ name: "package-coordinator", status: "in_progress", conclusion: null }],
    });
    const pending = validateInvocation(
      coordinator,
      "version-pr.yml",
      "push",
      "package-coordinator",
    );
    await vi.advanceTimersByTimeAsync(1);
    routes.set(path, {
      jobs: [{ name: "package-coordinator", status: "completed", conclusion: "success" }],
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(pending).resolves.toBeUndefined();
    expect(requests.filter((request) => request.path === path)).toHaveLength(2);
  });

  it("stops waiting after a bounded coordinator timeout", async () => {
    vi.useFakeTimers();
    routes.set("actions/runs/123/attempts/1/jobs?per_page=100&page=1", { jobs: [] });
    const pending = expect(
      validateInvocation(coordinator, "version-pr.yml", "push", "package-coordinator"),
    ).rejects.toThrow("has not succeeded");
    await vi.advanceTimersByTimeAsync(60_000);
    await pending;
    expect(requests.filter((request) => request.path.includes("/jobs?"))).toHaveLength(12);
  });

  it("starts under plain node without installed packages", () => {
    const folder = join(directory, "plain");
    mkdirSync(folder);
    writeFileSync(join(folder, "package.json"), json({ type: "module" }));
    for (const file of ["npm-release.ts", "npm-release-retry.ts"])
      copyFileSync(fileURLToPath(new URL(file, import.meta.url)), join(folder, file));
    const result = spawnSync(process.execPath, ["npm-release.ts", "restore"], {
      cwd: folder,
      encoding: "utf8",
      env: {},
    });
    expect(result.stderr).toContain("Missing GITHUB_REPOSITORY");
    expect(result.status).toBe(1);
  });
});

describe("one failed call during a release", () => {
  const artifactPath = "actions/artifacts/900";

  it.each(["network", "timeout", "body", 429, 500, 503] as const)(
    "reads from GitHub again after one failure: %s",
    async (failure) => {
      const waits = skipWaits();
      failures.set(artifactPath, [failure]);
      await expect(validateArtifact(reservation)).resolves.toBeUndefined();
      expect(requestsTo(artifactPath)).toHaveLength(2);
      expect(new Set(signals).size).toBe(2);
      expect(waits).toHaveLength(1);
    },
  );

  it.each([
    ["network", "fetch failed"],
    [503, "GitHub request failed with 503"],
  ] as const)("stops after four reads that all fail: %s", async (failure, message) => {
    const waits = skipWaits();
    failures.set(artifactPath, Array<Failure>(9).fill(failure));
    await expect(validateArtifact(reservation)).rejects.toThrow(message);
    expect(requestsTo(artifactPath)).toHaveLength(4);
    expect(waits).toHaveLength(3);
    expect(waits).toEqual([...new Set(waits)].sort((left, right) => left - right));
    expect(waits.every((wait) => wait > 0 && wait <= 10_000)).toBe(true);
  });

  it.each([
    [404, "Expected an object"],
    [401, "GitHub request failed with 401"],
    [403, "GitHub request failed with 403"],
    [422, "GitHub request failed with 422"],
  ])("asks GitHub once when it answers %s", async (status, message) => {
    const waits = skipWaits();
    failures.set(artifactPath, [status]);
    await expect(validateArtifact(reservation)).rejects.toThrow(message);
    expect(requestsTo(artifactPath)).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it.each(
    ["git/tags", "git/refs"].flatMap((path) =>
      (["network", "timeout", "body", 404, 429, 503] as const).map(
        (failure) => [path, failure] as const,
      ),
    ),
  )("sends a write to %s once when it fails: %s", async (path, failure) => {
    const waits = skipWaits();
    mutations.set("git/tags", { sha: "9".repeat(40) });
    mutations.set("git/refs", {});
    failures.set(path, [failure]);
    await expect(runNpmRelease("begin", join(directory, "write"))).rejects.toThrow();
    expect(requests.filter((request) => request.method !== "GET").map((write) => write.path)).toEqual(
      path === "git/tags" ? ["git/tags"] : ["git/tags", "git/refs"],
    );
    expect(waits).toEqual([]);
  });

  it("downloads the prepared artifact again after one failed download", async () => {
    const waits = skipWaits();
    writeFileSync(join(directory, "gh-fails-once"), "");
    await expect(restore(tag, join(directory, "restored"))).resolves.toMatchObject({
      artifactId: "900",
    });
    expect(recorded("gh-calls")).toEqual([900, 900]);
    expect(waits).toHaveLength(1);
  });

  it("downloads an artifact with another digest once and refuses it", async () => {
    const waits = skipWaits();
    vi.stubEnv("FAKE_ARTIFACT_ZIP", join(directory, "release-manifest.json"));
    await expect(restore(tag, join(directory, "restored"))).rejects.toThrow(
      "Artifact ZIP digest mismatch",
    );
    expect(recorded("gh-calls")).toEqual([900]);
    expect(waits).toEqual([]);
  });

  it("downloads a publish receipt again after one failed download", async () => {
    const waits = skipWaits();
    const attempt = installReceipt();
    writeFileSync(join(directory, "gh-fails-once"), "");
    await expect(acceptedReceipt(reservation, attempt)).resolves.toBe(true);
    expect(recorded("gh-calls")).toEqual([901, 901]);
    expect(waits).toHaveLength(1);
  });
});

describe("policy and sealed artifact gates", () => {
  it("accepts GitHub revision timestamps with offsets and fractional seconds", async () => {
    const revision = "1998-08-06T14:37:10.649+05:00";
    routes.set("rulesets/1", tagPolicy({ updated_at: revision }));
    vi.stubEnv("RESERVATION_RULESET_UPDATED_AT", revision);
    await expect(validatePolicies()).resolves.toBeUndefined();
    await expect(verifyPolicy()).resolves.toEqual({
      RESERVATION_RULESET_ID: "1",
      RESERVATION_RULESET_UPDATED_AT: revision,
    });
    vi.stubEnv("RESERVATION_RULESET_UPDATED_AT", "1998-08-06T09:37:10.649Z");
    await expect(validatePolicies()).rejects.toThrow("ruleset changed");
    vi.stubEnv("RESERVATION_RULESET_UPDATED_AT", "1998-08-06T14:37:10.650+05:00");
    await expect(validatePolicies()).rejects.toThrow("ruleset changed");
  });

  it("accepts active main-only environments and immutable reservation tags", async () => {
    await expect(validatePolicies()).resolves.toBeUndefined();
  });

  it("rejects stored main patterns when custom restrictions are disabled", async () => {
    routes.set("environments/npm-production", {
      can_admins_bypass: false,
      deployment_branch_policy: { protected_branches: true, custom_branch_policies: false },
    });
    await expect(validatePolicies()).rejects.toThrow("permit only main");
  });

  it("rejects tag protection with an administrator bypass", async () => {
    routes.set("rulesets/1", tagPolicy({ bypass_actors: [{ actor_id: 1 }] }));
    await expect(validatePolicies()).rejects.toThrow("without bypass");
  });

  it("accepts hidden bypass data only against the administrator-verified revision", async () => {
    routes.set("rulesets/1", tagPolicy({ bypass_actors: undefined }));
    await expect(validatePolicies()).resolves.toBeUndefined();
    routes.set(
      "rulesets/1",
      tagPolicy({ bypass_actors: undefined, updated_at: "1998-08-07T00:00:01Z" }),
    );
    await expect(validatePolicies()).rejects.toThrow("ruleset changed");
  });

  it.each(["RESERVATION_RULESET_ID", "RESERVATION_RULESET_UPDATED_AT"])(
    "requires setup pin %s",
    async (name) => {
      vi.stubEnv(name, "");
      await expect(validatePolicies()).rejects.toThrow(`Missing ${name}`);
    },
  );

  it("outputs policy setup evidence only when the administrator can see every bypass", async () => {
    await expect(verifyPolicy()).resolves.toEqual({
      RESERVATION_RULESET_ID: "1",
      RESERVATION_RULESET_UPDATED_AT: policyRevision,
    });
    routes.set("rulesets/1", tagPolicy({ bypass_actors: undefined }));
    await expect(verifyPolicy()).rejects.toThrow("visible empty ruleset bypass list");
  });

  it("rejects artifact replacement, expiration, and wrong attempt names", async () => {
    for (const change of [
      { expired: true },
      { digest: `sha256:${"f".repeat(64)}` },
      { name: "npm-release-456-3-cycling-coach" },
    ]) {
      routes.set("actions/artifacts/900", {
        id: 900,
        expired: false,
        name: "npm-release-456-2-cycling-coach",
        digest: `sha256:${reservation.artifactDigest}`,
        workflow_run: { id: 456, head_sha: preparation.workflowCommit },
        ...change,
      });
      await expect(validateArtifact(reservation)).rejects.toThrow("unavailable or mismatched");
    }
  });

  it("restores actual sealed ZIP bytes and exports source identity", async () => {
    const destination = join(directory, "restored");
    await runNpmRelease("restore", destination);
    expect(readFileSync(join(destination, release.archives[0].filename))).toEqual(
      readFileSync(join(directory, release.archives[0].filename)),
    );
    const outputs = readFileSync(join(directory, "output"), "utf8");
    expect(outputs).toContain(`commit=${source}\n`);
    expect(outputs).toContain(`ref=${tag}\n`);
    expect(outputs).toContain("preparation_run_attempt=2\n");
  });

  it("restores a same-day -1 release from its own archives", async () => {
    const sameDay = `${version}-1`;
    installRelease(sameDay);
    const destination = join(directory, "restored");
    const restored = await restore(`cycling-coach@${sameDay}`, destination);
    expect(restored.manifest).toEqual(manifest(release));
    expect(restored.manifest.version).toBe(sameDay);
    for (const name of ["cycling-coach", "enduragent"])
      expect(existsSync(join(destination, `${name}-${sameDay}.tgz`)), name).toBe(true);
  });

  it("reserves nothing for archives that another invocation prepared", async () => {
    await expect(runNpmRelease("reserve", directory)).rejects.toThrow(
      "Preparation invocation mismatch",
    );
    expect(requests.every((request) => request.method === "GET")).toBe(true);
  });

  it("reserves nothing when the version already has a reservation", async () => {
    vi.stubEnv("GITHUB_RUN_ID", preparation.runId);
    vi.stubEnv("GITHUB_RUN_ATTEMPT", preparation.attempt);
    vi.stubEnv("GITHUB_SHA", preparation.workflowCommit);
    await expect(runNpmRelease("reserve", directory)).rejects.toThrow(
      "A reservation already exists",
    );
    expect(requests.every((request) => request.method === "GET")).toBe(true);
  });

  it("rejects modified archive bytes and symlinked archives", () => {
    const path = join(directory, release.archives[0].filename);
    writeFileSync(path, "modified");
    expect(() => verifyArchives(release, directory)).toThrow("changed");
    rmSync(path);
    symlinkSync(join(directory, release.archives[1].filename), path);
    expect(() => verifyArchives(release, directory)).toThrow("regular file");
  });

  it("rejects unexpected ZIP entries before extracting them", async () => {
    writeFileSync(join(directory, "unexpected"), "extra");
    const path = zip("extra.zip", directory, [
      "release-manifest.json",
      ...release.archives.map((archive) => archive.filename),
      "unexpected",
    ]);
    reservation.artifactDigest = sha(readFileSync(path));
    routes.set(`git/tags/${reservationSha}`, {
      tag: `npm-stage/${tag}`,
      object: { type: "commit", sha: source },
      message: json(reservation),
    });
    routes.set("actions/artifacts/900", {
      expired: false,
      name: "npm-release-456-2-cycling-coach",
      digest: `sha256:${reservation.artifactDigest}`,
      workflow_run: { id: 456, head_sha: preparation.workflowCommit },
    });
    vi.stubEnv("FAKE_ARTIFACT_ZIP", path);
    await expect(restore(tag, join(directory, "restore-extra"))).rejects.toThrow(
      "Unexpected artifact entries",
    );
  });

  it("rejects a reservation whose catalog digest differs from the prepared manifest", async () => {
    routes.set(`git/tags/${reservationSha}`, {
      tag: `npm-stage/${tag}`,
      object: { type: "commit", sha: source },
      message: json({
        ...reservation,
        manifest: {
          ...release,
          catalog: { ...catalog, digest: "1".repeat(64) },
        },
      }),
    });
    await expect(restore(tag, join(directory, "restore-catalog"))).rejects.toThrow(
      "Reservation does not match prepared manifest",
    );
  });

  it("synthesizes a dummy catalog when validating input and ignores RELEASE_CATALOG", async () => {
    vi.stubEnv("RELEASE_COMMIT", source);
    vi.stubEnv("COORDINATOR_RUN_ID", coordinator.runId);
    vi.stubEnv("COORDINATOR_RUN_ATTEMPT", coordinator.attempt);
    vi.stubEnv("RELEASE_CATALOG", "not-json");
    vi.stubEnv("GITHUB_SHA", preparation.workflowCommit);
    await runNpmRelease("validate-input", directory);
    expect(readFileSync(join(directory, "output"), "utf8")).toContain(`commit=${source}\n`);
  });

  it("requires RELEASE_CATALOG when sealing archives", async () => {
    vi.stubEnv("RELEASE_VERSION", version);
    vi.stubEnv("RELEASE_COMMIT", source);
    vi.stubEnv("COORDINATOR_RUN_ID", coordinator.runId);
    vi.stubEnv("COORDINATOR_RUN_ATTEMPT", coordinator.attempt);
    await expect(runNpmRelease("seal", directory)).rejects.toThrow("Missing RELEASE_CATALOG");
  });
});

describe("latest promotion", () => {
  it("checks both package versions before changing either latest tag", () => {
    const read = vi.fn((name: string) => (name === "cycling-coach" ? "1998.8.6" : "1998.8.8"));
    const write = vi.fn();
    expect(() => promoteLatest(version, read, write)).toThrow("newer npm latest");
    expect(read.mock.calls).toEqual([["cycling-coach"], ["enduragent"]]);
    expect(write).not.toHaveBeenCalled();
  });

  it("treats the project same-day -N release as newer than its base date", () => {
    const latest: Record<string, string> = { "cycling-coach": version, enduragent: version };
    const writes: string[] = [];
    promoteLatest(
      `${version}-1`,
      (name) => latest[name],
      (name, next) => {
        writes.push(name);
        latest[name] = next;
      },
    );
    expect(writes).toEqual(["cycling-coach", "enduragent"]);
    expect(() =>
      promoteLatest(
        version,
        (name) => latest[name],
        () => {
          throw new Error("Must not write");
        },
      ),
    ).toThrow("newer npm latest");
  });

  it("rechecks before each mutation and refuses a concurrent newer version", () => {
    const latest: Record<string, string> = { "cycling-coach": "1998.8.6", enduragent: "1998.8.6" };
    const writes: string[] = [];
    expect(() =>
      promoteLatest(
        version,
        (name) => latest[name],
        (name, next) => {
          writes.push(name);
          latest[name] = next;
          latest.enduragent = "1998.8.8";
        },
      ),
    ).toThrow("newer npm latest");
    expect(writes).toEqual(["cycling-coach"]);
    expect(latest.enduragent).toBe("1998.8.8");
  });

  it("requires reconciliation when a mutation has an uncertain result", () => {
    const write = vi.fn(() => {
      throw new Error("Response lost");
    });
    expect(() => promoteLatest(version, () => "1998.8.6", write)).toThrow(
      "promotion is incomplete",
    );
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("leaves already promoted versions unchanged", () => {
    const write = vi.fn();
    promoteLatest(version, () => version, write);
    expect(write).not.toHaveBeenCalled();
  });
});

describe("direct publication and retry evidence", () => {
  function response(name: PackageName = "cycling-coach") {
    const archive = release.archives.find((entry) => entry.name === name)!;
    return {
      [name]: {
        name: archive.name,
        version,
        size: archive.size,
        integrity: `sha512-${Buffer.from(archive.sha512, "hex").toString("base64")}`,
      },
    };
  }

  function installPublisher(
    result: "accepted" | "interrupted",
    {
      latest = "1998.8.6",
      name = "cycling-coach",
      failedViews = 0,
    }: { latest?: string; name?: PackageName; failedViews?: number } = {},
  ) {
    installAttempt(name);
    const intent = name === "cycling-coach" ? "primary-intent" : "alias-intent";
    installRun(publisher, "release.yml", "workflow_dispatch", intent);
    vi.stubEnv("RELEASE_PACKAGE", name);
    const script = join(directory, "publisher.mjs");
    const calls = join(directory, "publisher-calls");
    const outcome =
      result === "accepted"
        ? `process.stdout.write(${JSON.stringify(json(response(name)))});`
        : "process.exitCode = 1;";
    writeFileSync(
      script,
      `import {appendFileSync, readFileSync} from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'view') {
  const views = ${JSON.stringify(join(directory, "publisher-views"))};
  appendFileSync(views, JSON.stringify(args) + '\\n');
  if (readFileSync(views, 'utf8').trim().split('\\n').length <= ${failedViews}) process.exitCode = 1;
  else process.stdout.write(${JSON.stringify(`${latest}\n`)});
} else {
  appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');
  ${outcome}
}
`,
    );
    vi.stubEnv("PUBLISHER_NODE", process.execPath);
    vi.stubEnv("PUBLISHER_NPM", script);
    vi.stubEnv("RECEIPT_PATH", join(directory, "publish-receipt.json"));
    return calls;
  }

  it("parses the package-keyed JSON emitted by npm 11.19.1", () => {
    expect(publishResponse(response(), release.archives[0], version)).toBeUndefined();
    expect(() =>
      publishResponse(response()["cycling-coach"], release.archives[0], version),
    ).toThrow("exactly the expected package");
    expect(() =>
      publishResponse({ ...response(), error: {} }, release.archives[0], version),
    ).toThrow("exactly the expected package");
    expect(() =>
      publishResponse(
        { "cycling-coach": { ...response()["cycling-coach"], size: 1 } },
        release.archives[0],
        version,
      ),
    ).toThrow("archive mismatch");
    expect(() =>
      publishResponse(
        {
          "cycling-coach": {
            ...response()["cycling-coach"],
            integrity: response("enduragent").enduragent.integrity,
          },
        },
        release.archives[0],
        version,
      ),
    ).toThrow("archive mismatch");
  });

  it("restores a verified accepted receipt and refuses to republish", async () => {
    installReceipt();
    await runNpmRelease("begin", join(directory, "resume"));
    expect(readFileSync(join(directory, "output"), "utf8")).toContain("publish=false\n");
    expect(requests.every((request) => request.method === "GET")).toBe(true);
    expect(npmCalls()).toEqual([]);
  });

  it("does not trust a receipt from a different publisher commit", async () => {
    const attempt = installReceipt();
    await expect(
      acceptedReceipt(reservation, {
        ...attempt,
        publisher: { ...publisher, workflowCommit: source },
      }),
    ).rejects.toThrow("identity mismatch");
  });

  it.each(["cycling-coach", "enduragent"] as const)(
    "publishes the exact %s archive straight to latest with provenance",
    async (name) => {
      const calls = installPublisher("accepted", { name });
      await runNpmRelease("publish", directory);
      expect(
        readFileSync(calls, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line)),
      ).toEqual([
        [
          "publish",
          join(directory, `${name}-${version}.tgz`),
          "--access",
          "public",
          "--ignore-scripts",
          "--json",
          "--provenance",
          "--tag",
          "latest",
          "--fetch-retries=0",
          "--fetch-timeout=30000",
          "--registry=https://registry.npmjs.org/",
        ],
      ]);
    },
  );

  it.each(["GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT"])(
    "refuses to publish an attempt that another %s owns",
    async (identity) => {
      const calls = installPublisher("accepted");
      vi.stubEnv(identity, "790");
      await expect(runNpmRelease("publish", directory)).rejects.toThrow("not owned");
      expect(existsSync(calls)).toBe(false);
    },
  );

  it("refuses to publish below the current npm latest before any request", async () => {
    const calls = installPublisher("accepted", { latest: "1998.8.8" });
    const waits = skipWaits();
    await expect(runNpmRelease("publish", directory)).rejects.toThrow("newer npm latest");
    expect(recorded("publisher-views")).toHaveLength(1);
    expect(waits).toEqual([]);
    expect(existsSync(calls)).toBe(false);
    expect(existsSync(join(directory, "publish-receipt.json"))).toBe(false);
  });

  it.each(["accepted", "interrupted"] as const)(
    "records %s publication without a second request",
    async (result) => {
      const calls = installPublisher(result);
      if (result === "accepted") await runNpmRelease("publish", directory);
      else await expect(runNpmRelease("publish", directory)).rejects.toThrow();
      expect(JSON.parse(readFileSync(join(directory, "publish-receipt.json"), "utf8")).status).toBe(
        result === "accepted" ? "accepted" : "unknown",
      );
      await expect(runNpmRelease("publish", directory)).rejects.toThrow("EEXIST");
      expect(readFileSync(calls, "utf8").trim().split("\n")).toHaveLength(1);
    },
  );

  it("looks up latest again after one failed lookup and publishes once", async () => {
    installPublisher("accepted", { failedViews: 1 });
    const waits = skipWaits();
    await runNpmRelease("publish", directory);
    expect(recorded("publisher-views")).toEqual(
      Array(2).fill([
        "view",
        "cycling-coach@latest",
        "version",
        "--registry=https://registry.npmjs.org/",
      ]),
    );
    expect(recorded("publisher-calls")).toHaveLength(1);
    expect(waits).toHaveLength(1);
  });

  it("publishes nothing when every latest lookup fails", async () => {
    installPublisher("accepted", { failedViews: 9 });
    skipWaits();
    await expect(runNpmRelease("publish", directory)).rejects.toThrow("Command failed");
    expect(recorded("publisher-views")).toHaveLength(4);
    expect(recorded("publisher-calls")).toEqual([]);
    expect(existsSync(join(directory, "publish-receipt.json"))).toBe(false);
  });

  it("starts a failing publish once", async () => {
    installPublisher("interrupted");
    const waits = skipWaits();
    await expect(runNpmRelease("publish", directory)).rejects.toThrow("Command failed");
    expect(recorded("publisher-calls")).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  describe.each([
    ["primary-intent", "cycling-coach"],
    ["alias-intent", "enduragent"],
  ] as const)("when GitHub still lists %s as running", (intent, name) => {
    const path = `actions/runs/${publisher.runId}/attempts/${publisher.attempt}/jobs?per_page=100&page=1`;
    const list = (status: string, conclusion: string | null) =>
      routes.set(path, { jobs: [{ name: intent, status, conclusion }] });

    it("publishes once the job is listed as successful", async () => {
      installPublisher("accepted", { name });
      list("in_progress", null);
      const waits = skipWaits(() => list("completed", "success"));
      await runNpmRelease("publish", directory);
      expect(waits).toEqual([5_000]);
      expect(requestsTo(path)).toHaveLength(2);
      expect(recorded("publisher-calls")).toHaveLength(1);
    });

    it("stops after a minute", async () => {
      installPublisher("accepted", { name });
      list("in_progress", null);
      const waits = skipWaits();
      await expect(runNpmRelease("publish", directory)).rejects.toThrow(
        `Required job ${intent} has not succeeded`,
      );
      expect(waits).toEqual(Array(11).fill(5_000));
      expect(recorded("publisher-calls")).toEqual([]);
    });

    it("stops at once when the job failed", async () => {
      installPublisher("accepted", { name });
      list("completed", "failure");
      const waits = skipWaits();
      await expect(runNpmRelease("publish", directory)).rejects.toThrow(
        `Required job ${intent} has not succeeded`,
      );
      expect(waits).toEqual([]);
      expect(requestsTo(path)).toHaveLength(1);
      expect(recorded("publisher-calls")).toEqual([]);
    });
  });

  it("begins no enduragent attempt before cycling-coach has one", async () => {
    vi.stubEnv("RELEASE_PACKAGE", "enduragent");
    await expect(runNpmRelease("begin", join(directory, "resume"))).rejects.toThrow(
      "Primary package has not been published",
    );
    expect(requests.every((request) => request.method === "GET")).toBe(true);
  });
});

describe("recovery from an unclear publish outcome", () => {
  const sites = [
    { site: "an earlier cycling-coach attempt", running: "cycling-coach", unclear: "cycling-coach" },
    { site: "an earlier enduragent attempt", running: "enduragent", unclear: "enduragent" },
    { site: "cycling-coach before enduragent", running: "enduragent", unclear: "cycling-coach" },
  ] as const;
  type Site = (typeof sites)[number];
  const evidence = {
    unknown: (name: PackageName) => installReceipt(name, { status: "unknown" }),
    missing: (name: PackageName) => {
      installAttempt(name);
      routes.set(receiptRoute(name).path, { artifacts: [] });
    },
    expired: (name: PackageName) => {
      installReceipt(name, {}, { expired: true });
      rmSync(join(directory, `receipt-${name === "cycling-coach" ? 901 : 902}.zip`));
    },
  };
  const across = <Entry>(entries: readonly Entry[]) =>
    sites.flatMap((site) => entries.map((entry) => [site.site, entry, site] as const));

  function resume({ running, unclear }: Site) {
    if (unclear === "enduragent") installReceipt("cycling-coach");
    vi.stubEnv("RELEASE_PACKAGE", running);
    vi.stubEnv("GITHUB_RUN_ID", "790");
    return runNpmRelease("begin", join(directory, "resume"));
  }

  function outputs() {
    const path = join(directory, "output");
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  }

  function expectStopped() {
    expect(requests.every((request) => request.method === "GET")).toBe(true);
    expect(outputs()).not.toContain("publish=");
  }

  it.each(across(Object.keys(evidence) as (keyof typeof evidence)[]))(
    "accepts %s (receipt %s) when npm has the prepared archive",
    async (_site, kind, site) => {
      evidence[kind](site.unclear);
      const spec = `${site.unclear}@${version}`;
      installViews({ [spec]: json(publicMetadata(site.unclear)) });
      const created = site.running === site.unclear ? [] : [site.running];
      if (created.length > 0) {
        mutations.set("git/tags", { sha: "9".repeat(40) });
        mutations.set("git/refs", {});
      }
      await resume(site);
      expect(npmCalls()).toEqual([viewOf(spec)]);
      expect(outputs()).toContain(`publish=${created.length > 0}\n`);
      expect(requests.filter((request) => request.method !== "GET")).toEqual(
        created.flatMap((name) => {
          const attemptTag = `npm-stage-attempt/${tag}/${name}`;
          const attempt = {
            reservation: reservationSha,
            name,
            publisher: { ...publisher, runId: "790" },
          };
          return [
            {
              path: "git/tags",
              method: "POST",
              body: {
                tag: attemptTag,
                message: json(attempt),
                object: publisher.workflowCommit,
                type: "commit",
              },
            },
            {
              path: "git/refs",
              method: "POST",
              body: { ref: `refs/tags/${attemptTag}`, sha: "9".repeat(40) },
            },
          ];
        }),
      );
    },
  );

  it.each(across(Object.keys(evidence) as (keyof typeof evidence)[]))(
    "stops for %s (receipt %s) when npm does not have the version",
    async (_site, kind, site) => {
      evidence[kind](site.unclear);
      await expect(resume(site)).rejects.toThrow(
        `Unclear publish outcome: cannot read ${site.unclear}@${version} from the public npm registry; refusing to publish it again`,
      );
      expect(npmCalls()).toEqual([viewOf(`${site.unclear}@${version}`)]);
      expectStopped();
    },
  );

  const wrongPublicVersions: Record<string, (name: PackageName) => string> = {
    "another integrity": (name) =>
      json({ ...publicMetadata(name), dist: { integrity: `sha512-${"A".repeat(86)}==` } }),
    "no integrity": (name) => json({ ...publicMetadata(name), dist: undefined }),
    "another version": (name) => json({ ...publicMetadata(name), version: "1998.8.6" }),
    "another name": (name) => json({ ...publicMetadata(name), name: "cycling" }),
    "several versions": (name) => json([publicMetadata(name)]),
    "no output": () => "",
    "broken output": () => "{",
  };
  it.each(across(Object.keys(wrongPublicVersions)))(
    "stops for %s when npm reports %s",
    async (_site, kind, site) => {
      evidence.unknown(site.unclear);
      const spec = `${site.unclear}@${version}`;
      installViews({ [spec]: wrongPublicVersions[kind](site.unclear) });
      await expect(resume(site)).rejects.toThrow(
        /^Unclear publish outcome: .*(?:cannot read|is not the prepared archive).*; refusing to publish it again$/u,
      );
      expect(npmCalls()).toEqual([viewOf(spec)]);
      expectStopped();
    },
  );

  const unknown = { status: "unknown" };
  const otherRun = { id: 1, head_sha: publisher.workflowCommit };
  const otherCommit = { id: Number(publisher.runId), head_sha: source };
  const mismatches: Record<string, (name: PackageName) => void> = {
    "another reservation": (name) =>
      installReceipt(name, { ...unknown, reservation: "f".repeat(40) }),
    "another package": (name) => installReceipt(name, { ...unknown, name: "cycling" }),
    "another publisher": (name) => installReceipt(name, { ...unknown, publisher: preparation }),
    "another manifest": (name) =>
      installReceipt(name, { ...unknown, manifestSha256: "0".repeat(64) }),
    "an unexpected status": (name) => installReceipt(name, { status: "rejected" }),
    "another artifact digest": (name) =>
      installReceipt(name, unknown, { digest: `sha256:${"0".repeat(64)}` }),
    "another artifact name": (name) => installReceipt(name, unknown, { name: "receipt" }),
    "another artifact run": (name) => installReceipt(name, unknown, { workflow_run: otherRun }),
    "another artifact commit": (name) =>
      installReceipt(name, unknown, { workflow_run: otherCommit }),
    "an expired artifact from another commit": (name) =>
      installReceipt(name, unknown, { workflow_run: otherCommit, expired: true }),
    "no expiry state": (name) => installReceipt(name, unknown, { expired: undefined }),
    "two artifacts": (name) => {
      installReceipt(name, unknown);
      const { path } = receiptRoute(name);
      const { artifacts } = routes.get(path) as { artifacts: unknown[] };
      routes.set(path, { artifacts: [...artifacts, ...artifacts] });
    },
    "no artifact list": (name) => {
      installAttempt(name);
    },
  };
  it.each(across(Object.keys(mismatches)))(
    "never asks npm about %s when its receipt has %s",
    async (_site, kind, site) => {
      mismatches[kind](site.unclear);
      installViews({ [`${site.unclear}@${version}`]: json(publicMetadata(site.unclear)) });
      await expect(resume(site)).rejects.toThrow(/^Publish receipt/u);
      expect(npmCalls()).toEqual([]);
      expectStopped();
    },
  );
});

describe("public verification", () => {
  function installPublic(latest: Record<PackageName, string>) {
    const views: Record<string, string> = {};
    for (const archive of release.archives) {
      installAttempt(archive.name);
      const metadata = publicMetadata(archive.name);
      views[`${archive.name}@${version}`] = json(metadata);
      views[`${archive.name}@latest`] = `${latest[archive.name]}\n`;
      publicFiles.set(
        metadata.dist.tarball,
        new Uint8Array(readFileSync(join(directory, `${archive.name}-${version}.tgz`))),
      );
      publicFiles.set(metadata.dist.attestations.url, "{}");
    }
    installViews(views);
    vi.stubEnv("REPOSITORY_ID", "1");
    vi.stubEnv("REPOSITORY_OWNER_ID", "2");
  }

  it("requires both exact archives and both latest tags", async () => {
    installPublic({ "cycling-coach": version, enduragent: version });
    await expect(runNpmRelease("verify-public", join(directory, "ok"))).resolves.toBeUndefined();
    installPublic({ "cycling-coach": version, enduragent: "1998.8.6" });
    await expect(runNpmRelease("verify-public", join(directory, "old"))).rejects.toThrow(
      "npm latest is not this release for both packages",
    );
  });

  it.each(["name", "version", "dist"])("rejects public metadata with another %s", async (field) => {
    installPublic({ "cycling-coach": version, enduragent: version });
    const metadata = { ...publicMetadata("enduragent"), [field]: { integrity: "other" } };
    installViews({
      [`cycling-coach@${version}`]: json(publicMetadata("cycling-coach")),
      [`enduragent@${version}`]: json(metadata),
    });
    for (const command of ["verify-public", "reconcile"])
      await expect(runNpmRelease(command, join(directory, command))).rejects.toThrow(
        `enduragent@${version} is not the prepared archive`,
      );
  });
});
