#!/usr/bin/env tsx

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export interface NpmAttestationExpectation {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  readonly repository: string;
  readonly workflow: string;
  readonly ref: string;
  readonly workflowCommit: string;
  readonly invocationId: string;
  readonly allowPriorInvocation?: boolean;
  readonly releaseTag: string;
  readonly eventName: string;
  readonly repositoryId: string;
  readonly repositoryOwnerId: string;
}

export interface NpmProvenanceIdentity {
  readonly issuer: "https://token.actions.githubusercontent.com";
  readonly uri: string;
}

export type NpmProvenanceBundleVerifier = (
  bundle: Record<string, unknown>,
  identity: NpmProvenanceIdentity,
) => Promise<void>;

const npmVersionPattern = /^([1-9]\d{3})\.([1-9]|1[0-2])\.(0|[1-9]\d*)(?:-[1-9]\d*)?$/u;

export function requireNpmVersion(value: unknown): string {
  if (typeof value !== "string" || !npmVersionPattern.test(value)) {
    throw new TypeError("npm release version is invalid");
  }
  return value;
}

function exactObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!exactObject(value)) throw new TypeError(`${label} is invalid`);
  return value;
}

function requireArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${label} is invalid`);
  return value;
}

function requireEntry<T>(entries: ReadonlyMap<string, T>, key: string, label: string): T {
  const entry = entries.get(key);
  if (entry === undefined) throw new TypeError(`${label} is missing`);
  return entry;
}

export function inspectNpmAttestationClaims(
  metadata: unknown,
  expected: NpmAttestationExpectation,
): { bundle: Record<string, unknown>; workflowRef: string } {
  const document = requireRecord(metadata, "npm attestation document");
  const attestations = requireArray(document.attestations, "npm attestations");
  const types = [
    "https://slsa.dev/provenance/v1",
    "https://github.com/npm/attestation/tree/main/specs/publish/v0.1",
  ] as const;
  const statementTypes = new Map<string, string>([
    [types[0], "https://in-toto.io/Statement/v1"],
    [types[1], "https://in-toto.io/Statement/v0.1"],
  ]);
  const expectedPurl = `pkg:npm/${expected.name}@${expected.version}`;
  const integrityMatch = /^sha512-([A-Za-z0-9+/]+={0,2})$/u.exec(expected.integrity);
  if (!integrityMatch) throw new TypeError("expected npm integrity is invalid");
  const expectedHex = Buffer.from(integrityMatch[1], "base64").toString("hex");
  const statements = new Map<string, Record<string, unknown>>();
  const bundles = new Map<string, Record<string, unknown>>();
  for (const raw of attestations) {
    const attestation = requireRecord(raw, "npm attestation");
    if (typeof attestation.predicateType !== "string")
      throw new TypeError("npm attestation predicate type is invalid");
    const bundle = requireRecord(attestation.bundle, "npm attestation bundle");
    const envelope = requireRecord(bundle.dsseEnvelope, "npm DSSE envelope");
    if (typeof envelope.payload !== "string") throw new TypeError("npm DSSE payload is invalid");
    let statement: unknown;
    try {
      statement = JSON.parse(Buffer.from(envelope.payload, "base64").toString("utf8"));
    } catch {
      throw new TypeError("npm DSSE statement is invalid");
    }
    const decoded = requireRecord(statement, "npm DSSE statement");
    if (!types.includes(attestation.predicateType as (typeof types)[number])) {
      const subjects = Array.isArray(decoded.subject) ? decoded.subject : [];
      if (subjects.some((subject) => exactObject(subject) && subject.name === expectedPurl))
        throw new TypeError("unexpected npm attestation predicate for release subject");
      continue;
    }
    if (statements.has(attestation.predicateType))
      throw new TypeError("duplicate npm attestation predicate");
    statements.set(attestation.predicateType, decoded);
    bundles.set(attestation.predicateType, bundle);
  }
  if (statements.size !== types.length)
    throw new TypeError("required npm attestations are missing");
  for (const type of types) {
    const statement = requireEntry(statements, type, "npm attestation statement");
    if (statement._type !== statementTypes.get(type) || statement.predicateType !== type)
      throw new TypeError("npm attestation statement type is invalid");
    const matchingSubjects = requireArray(statement.subject, "npm attestation subjects").filter(
      (subject) => {
        if (!exactObject(subject) || subject.name !== expectedPurl || !exactObject(subject.digest))
          return false;
        return subject.digest.sha512 === expectedHex;
      },
    );
    if (matchingSubjects.length !== 1)
      throw new TypeError("npm attestation subject digest binding is invalid");
  }
  const provenance = requireRecord(
    requireEntry(statements, types[0], "npm provenance statement").predicate,
    "npm provenance predicate",
  );
  const definition = requireRecord(provenance.buildDefinition, "npm provenance build definition");
  const internal = requireRecord(
    definition.internalParameters,
    "npm provenance internal parameters",
  );
  const githubInternal = requireRecord(internal.github, "npm provenance GitHub parameters");
  const external = requireRecord(
    definition.externalParameters,
    "npm provenance external parameters",
  );
  const workflow = requireRecord(external.workflow, "npm provenance workflow");
  const workflowRef = typeof workflow.ref === "string" ? workflow.ref : "";
  if (workflow.repository !== expected.repository)
    throw new TypeError("npm provenance repository rename boundary requires a new release version");
  const dependencies = requireArray(
    definition.resolvedDependencies,
    "npm provenance resolved dependencies",
  );
  const matchingDependencies = dependencies.filter((dependency) => {
    if (!exactObject(dependency) || !exactObject(dependency.digest)) return false;
    return (
      dependency.digest.gitCommit === expected.workflowCommit &&
      dependency.uri === `git+${expected.repository}@${workflowRef}`
    );
  });
  const runDetails = requireRecord(provenance.runDetails, "npm provenance run details");
  const builder = requireRecord(runDetails.builder, "npm provenance builder");
  const runMetadata = requireRecord(runDetails.metadata, "npm provenance run metadata");
  const eventNameMatches =
    expected.allowPriorInvocation === true && workflowRef === `refs/tags/${expected.releaseTag}`
      ? githubInternal.event_name === "push" || githubInternal.event_name === "workflow_dispatch"
      : githubInternal.event_name === expected.eventName;
  if (
    definition.buildType !==
      "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1" ||
    workflow.repository !== expected.repository ||
    workflow.path !== expected.workflow ||
    (workflowRef !== expected.ref &&
      (!expected.allowPriorInvocation || workflowRef !== `refs/tags/${expected.releaseTag}`)) ||
    matchingDependencies.length !== 1 ||
    !eventNameMatches ||
    githubInternal.repository_id !== expected.repositoryId ||
    githubInternal.repository_owner_id !== expected.repositoryOwnerId ||
    builder.id !== "https://github.com/actions/runner/github-hosted" ||
    (expected.allowPriorInvocation
      ? typeof runMetadata.invocationId !== "string" ||
        !new RegExp(
          `^${expected.repository.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/actions/runs/[1-9]\\d*/attempts/[1-9]\\d*$`,
          "u",
        ).test(runMetadata.invocationId)
      : runMetadata.invocationId !== expected.invocationId)
  )
    throw new TypeError("npm provenance workflow binding is invalid");
  const publish = requireRecord(
    requireEntry(statements, types[1], "npm publish statement").predicate,
    "npm publish predicate",
  );
  if (
    publish.name !== expected.name ||
    publish.version !== expected.version ||
    publish.registry !== "https://registry.npmjs.org"
  )
    throw new TypeError("npm publish attestation binding is invalid");
  return { bundle: requireEntry(bundles, types[0], "npm provenance bundle"), workflowRef };
}

export async function verifyNpmProvenanceBundle(
  metadata: unknown,
  expected: NpmAttestationExpectation,
  verifyBundle: NpmProvenanceBundleVerifier,
): Promise<void> {
  const { bundle, workflowRef } = inspectNpmAttestationClaims(metadata, expected);
  await verifyBundle(bundle, {
    issuer: "https://token.actions.githubusercontent.com",
    uri: `${expected.repository}/${expected.workflow}@${workflowRef}`,
  });
}

function argument(name: string): string {
  const index = process.argv.indexOf(`--${name}`);
  const value = index === -1 ? undefined : process.argv[index + 1];
  if (!value || value.startsWith("--")) throw new TypeError(`missing --${name}`);
  return value;
}

async function main(): Promise<void> {
  const metadata = JSON.parse(await readFile(resolve(argument("metadata")), "utf8")) as unknown;
  const { verify: verifySigstore } = await import("sigstore");
  await verifyNpmProvenanceBundle(
    metadata,
    {
      name: argument("name"),
      version: requireNpmVersion(argument("version")),
      integrity: argument("integrity"),
      repository: argument("repository"),
      workflow: argument("workflow"),
      ref: argument("ref"),
      workflowCommit: argument("workflow-commit"),
      invocationId: argument("invocation-id"),
      allowPriorInvocation: argument("allow-prior-invocation") === "true",
      releaseTag: argument("release-tag"),
      eventName: argument("event-name"),
      repositoryId: argument("repository-id"),
      repositoryOwnerId: argument("repository-owner-id"),
    },
    async (bundle, identity) => {
      const escapedIdentity = identity.uri.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      await verifySigstore(bundle as Parameters<typeof verifySigstore>[0], {
        certificateIssuer: identity.issuer,
        certificateIdentityURI: `^${escapedIdentity}$`,
      });
    },
  );
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : "npm provenance verification failed"}\n`,
    );
    process.exitCode = 1;
  });
}
