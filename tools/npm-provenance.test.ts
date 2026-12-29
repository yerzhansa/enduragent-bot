import { describe, expect, it, vi } from "vitest";

import {
  inspectNpmAttestationClaims,
  requireNpmVersion,
  verifyNpmProvenanceBundle,
} from "./npm-provenance.js";

const npmVersion = "2026.8.7";

describe("advertised npm attestation claims", () => {
  const integrityBytes = Buffer.alloc(64, 7);
  const integrity = `sha512-${integrityBytes.toString("base64")}`;
  const expectation = {
    name: "cycling-coach",
    version: npmVersion,
    integrity,
    repository: "https://github.com/yerzhansa/enduragent",
    workflow: ".github/workflows/release.yml",
    ref: `refs/tags/cycling-coach@${npmVersion}`,
    releaseTag: `cycling-coach@${npmVersion}`,
    workflowCommit: "a".repeat(40),
    invocationId: "https://github.com/yerzhansa/enduragent/actions/runs/456/attempts/1",
    eventName: "push",
    repositoryId: "1209631813",
    repositoryOwnerId: "23091036",
  };

  function attestation(predicateType: string, predicate: unknown, version = npmVersion) {
    const statement = {
      _type:
        predicateType === "https://slsa.dev/provenance/v1"
          ? "https://in-toto.io/Statement/v1"
          : "https://in-toto.io/Statement/v0.1",
      subject: [
        {
          name: `pkg:npm/cycling-coach@${version}`,
          digest: { sha512: integrityBytes.toString("hex") },
        },
      ],
      predicateType,
      predicate,
    };
    return {
      predicateType,
      bundle: {
        dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString("base64") },
      },
    };
  }

  function document(
    commit = expectation.workflowCommit,
    ref = expectation.ref,
    eventName = expectation.eventName,
    version = npmVersion,
  ) {
    return {
      attestations: [
        attestation(
          "https://slsa.dev/provenance/v1",
          {
            buildDefinition: {
              buildType: "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
              internalParameters: {
                github: {
                  event_name: eventName,
                  repository_id: expectation.repositoryId,
                  repository_owner_id: expectation.repositoryOwnerId,
                },
              },
              externalParameters: {
                workflow: {
                  ref,
                  repository: expectation.repository,
                  path: expectation.workflow,
                },
              },
              resolvedDependencies: [
                {
                  uri: `git+${expectation.repository}@${ref}`,
                  digest: { gitCommit: commit },
                },
              ],
            },
            runDetails: {
              builder: { id: "https://github.com/actions/runner/github-hosted" },
              metadata: { invocationId: expectation.invocationId },
            },
          },
          version,
        ),
        attestation(
          "https://github.com/npm/attestation/tree/main/specs/publish/v0.1",
          { name: expectation.name, version, registry: "https://registry.npmjs.org" },
          version,
        ),
      ],
    };
  }

  it("accepts statements bound to the exact tarball, workflow, ref, and commit", () => {
    expect(() => inspectNpmAttestationClaims(document(), expectation)).not.toThrow();
  });

  it("binds main dispatch provenance to the publisher workflow commit independently of source", () => {
    const sourceCommit = expectation.workflowCommit;
    const main = {
      ...expectation,
      ref: "refs/heads/main",
      eventName: "workflow_dispatch",
      workflowCommit: "b".repeat(40),
    };
    const metadata = document(main.workflowCommit, main.ref, main.eventName);
    expect(() => inspectNpmAttestationClaims(metadata, main)).not.toThrow();
    expect(() =>
      inspectNpmAttestationClaims(metadata, { ...main, workflowCommit: sourceCommit }),
    ).toThrow("workflow binding");
    expect(() =>
      inspectNpmAttestationClaims(metadata, {
        ...main,
        invocationId: "https://github.com/yerzhansa/enduragent/actions/runs/999/attempts/1",
      }),
    ).toThrow("workflow binding");
  });

  it("accepts workflow_dispatch provenance on the exact release tag ref", () => {
    const dispatched = { ...expectation, eventName: "workflow_dispatch" };
    const metadata = document();
    const provenance = metadata.attestations.find(
      (entry) => entry.predicateType === "https://slsa.dev/provenance/v1",
    )!;
    const statement = JSON.parse(
      Buffer.from(provenance.bundle.dsseEnvelope.payload, "base64").toString("utf8"),
    ) as {
      predicate: { buildDefinition: { internalParameters: { github: { event_name: string } } } };
    };
    statement.predicate.buildDefinition.internalParameters.github.event_name = "workflow_dispatch";
    provenance.bundle.dsseEnvelope.payload = Buffer.from(JSON.stringify(statement)).toString(
      "base64",
    );
    expect(() => inspectNpmAttestationClaims(metadata, dispatched)).not.toThrow();
  });

  it("cryptographically verifies the exact SLSA bundle with the pinned workflow identity", async () => {
    const metadata = document();
    const provenanceBundle = metadata.attestations.find(
      (entry) => entry.predicateType === "https://slsa.dev/provenance/v1",
    )!.bundle;
    let calls = 0;
    await verifyNpmProvenanceBundle(metadata, expectation, async (bundle, identity) => {
      calls += 1;
      expect(bundle).toBe(provenanceBundle);
      expect(identity).toEqual({
        issuer: "https://token.actions.githubusercontent.com",
        uri: `https://github.com/yerzhansa/enduragent/.github/workflows/release.yml@${expectation.ref}`,
      });
    });
    expect(calls).toBe(1);
    await expect(
      verifyNpmProvenanceBundle(metadata, expectation, async () => {
        throw new TypeError("certificate identity mismatch");
      }),
    ).rejects.toThrow("certificate identity mismatch");
  });

  it.each([npmVersion, `${npmVersion}-1`, `${npmVersion}-12`])(
    "verifies main dispatch provenance for release version %s",
    async (version) => {
      const main = { ref: "refs/heads/main", eventName: "workflow_dispatch" };
      const verifyBundle = vi.fn(async () => undefined);
      await verifyNpmProvenanceBundle(
        document(expectation.workflowCommit, main.ref, main.eventName, version),
        {
          ...expectation,
          ...main,
          version: requireNpmVersion(version),
          releaseTag: `cycling-coach@${version}`,
        },
        verifyBundle,
      );
      expect(verifyBundle).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["-0", "-01", "-beta", "-1.2", "-", "-1-1", "+1"])(
    "rejects the version suffix %s",
    (suffix) => {
      expect(() => requireNpmVersion(`${npmVersion}${suffix}`)).toThrow("version is invalid");
    },
  );

  it("does not accept a same-day attestation for the base version", () => {
    const sameDay = document(undefined, undefined, undefined, `${npmVersion}-1`);
    expect(() => inspectNpmAttestationClaims(sameDay, expectation)).toThrow("subject digest");
  });

  it("rejects commit drift and duplicate provenance statements", () => {
    expect(() => inspectNpmAttestationClaims(document("f".repeat(40)), expectation)).toThrow(
      "workflow binding",
    );
    const duplicate = document();
    duplicate.attestations.push(duplicate.attestations[0]);
    expect(() => inspectNpmAttestationClaims(duplicate, expectation)).toThrow("duplicate");
    const extra = document();
    extra.attestations.push(attestation("https://example.invalid/extra", {}));
    expect(() => inspectNpmAttestationClaims(extra, expectation)).toThrow("unexpected");
  });

  it("permits a prior same-repository invocation only for exact resume", () => {
    const prior = document();
    const payload = JSON.parse(
      Buffer.from(prior.attestations[0].bundle.dsseEnvelope.payload, "base64").toString("utf8"),
    ) as { predicate: { runDetails: { metadata: { invocationId: string } } } };
    payload.predicate.runDetails.metadata.invocationId =
      "https://github.com/yerzhansa/enduragent/actions/runs/123/attempts/2";
    prior.attestations[0].bundle.dsseEnvelope.payload = Buffer.from(
      JSON.stringify(payload),
    ).toString("base64");
    expect(() =>
      inspectNpmAttestationClaims(prior, { ...expectation, allowPriorInvocation: true }),
    ).not.toThrow();
    expect(() => inspectNpmAttestationClaims(prior, expectation)).toThrow("workflow binding");
  });

  it("permits a prior tag invocation across push and workflow_dispatch reruns", () => {
    const prior = document();
    const payload = JSON.parse(
      Buffer.from(prior.attestations[0].bundle.dsseEnvelope.payload, "base64").toString("utf8"),
    ) as {
      predicate: {
        buildDefinition: { internalParameters: { github: { event_name: string } } };
        runDetails: { metadata: { invocationId: string } };
      };
    };
    payload.predicate.buildDefinition.internalParameters.github.event_name = "workflow_dispatch";
    payload.predicate.runDetails.metadata.invocationId =
      "https://github.com/yerzhansa/enduragent/actions/runs/123/attempts/1";
    prior.attestations[0].bundle.dsseEnvelope.payload = Buffer.from(
      JSON.stringify(payload),
    ).toString("base64");
    expect(() =>
      inspectNpmAttestationClaims(prior, { ...expectation, allowPriorInvocation: true }),
    ).not.toThrow();
    expect(() => inspectNpmAttestationClaims(prior, expectation)).toThrow("workflow binding");
  });

  it("fails closed at the repository rename migration boundary", () => {
    const renamed = document();
    const payload = JSON.parse(
      Buffer.from(renamed.attestations[0].bundle.dsseEnvelope.payload, "base64").toString("utf8"),
    ) as {
      predicate: {
        buildDefinition: { externalParameters: { workflow: { repository: string } } };
      };
    };
    payload.predicate.buildDefinition.externalParameters.workflow.repository =
      "https://github.com/yerzhansa/cycling-coach";
    renamed.attestations[0].bundle.dsseEnvelope.payload = Buffer.from(
      JSON.stringify(payload),
    ).toString("base64");
    expect(() =>
      inspectNpmAttestationClaims(renamed, { ...expectation, allowPriorInvocation: true }),
    ).toThrow("repository rename boundary requires a new release version");
  });
});
