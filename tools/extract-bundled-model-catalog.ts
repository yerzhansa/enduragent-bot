import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  ModelCatalogSnapshotSchema,
  type ModelCatalogSnapshot,
} from "@enduragent/coach-contract/model-catalog";
import { jsonBytes, sha256 } from "./model-catalog-bytes.js";
import {
  BUNDLED_MODEL_CATALOG_ARTIFACT,
  IMAGE_BUNDLED_CATALOG_ENTRY,
  NPM_BUNDLED_CATALOG_ENTRY,
} from "./bundled-model-catalog-artifact.js";
import {
  CatalogDigestSchema,
  type CatalogDigest,
  type ReleaseBinding,
} from "./model-catalog-release-pin.js";

const execFileAsync = promisify(execFile);
const MAX_BUFFER = 32 * 1024 * 1024;
const GHCR_NAMESPACE = "ghcr.io/yerzhansa";

export class BundledCatalogExtractError extends Error {
  constructor(
    readonly code: "unreadable" | "mismatch",
    message: string,
  ) {
    super(message);
    this.name = "BundledCatalogExtractError";
  }
}

export type ArtifactLocator =
  | { kind: "npm-tarball"; path: string }
  | {
      kind: "oci-image";
      reference: string;
      image: "cycling-coach" | "enduragent";
      platform: "linux/amd64" | "linux/arm64";
    };

export type ExtractedCatalog = Readonly<{
  artifact: ArtifactLocator;
  snapshot: ModelCatalogSnapshot;
  digest: CatalogDigest;
  revision: number;
}>;

export type DockerCommandRunner = (args: readonly string[]) => Promise<string>;

export type ExtractBundledCatalogOptions = {
  readonly docker?: DockerCommandRunner;
};

async function runUtf8(command: string, args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(command, [...args], {
      encoding: "utf8",
      maxBuffer: MAX_BUFFER,
    });
    return stdout;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    throw new BundledCatalogExtractError("unreadable", `${command} failed: ${detail}`);
  }
}

async function runBuffer(command: string, args: readonly string[]): Promise<Buffer> {
  try {
    const { stdout } = await execFileAsync(command, [...args], {
      encoding: "buffer",
      maxBuffer: MAX_BUFFER,
    });
    return stdout;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    throw new BundledCatalogExtractError("unreadable", `${command} failed: ${detail}`);
  }
}

function defaultDocker(args: readonly string[]): Promise<string> {
  return runUtf8("docker", args);
}

async function catalogFromSealedBytes(
  bytes: Uint8Array,
  artifact: ArtifactLocator,
): Promise<ExtractedCatalog> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new BundledCatalogExtractError("unreadable", "bundled catalog artifact is not JSON");
  }
  const snapshot = ModelCatalogSnapshotSchema.safeParse(parsed);
  if (!snapshot.success) {
    throw new BundledCatalogExtractError(
      "unreadable",
      "bundled catalog artifact is not a catalog snapshot",
    );
  }
  const digest = CatalogDigestSchema.parse((await sha256(jsonBytes(snapshot.data))).hex);
  return Object.freeze({
    artifact,
    snapshot: snapshot.data,
    digest,
    revision: snapshot.data.revision,
  });
}

function referenceMatchesImage(reference: string, image: "cycling-coach" | "enduragent"): boolean {
  const name = `${GHCR_NAMESPACE}/${image}`;
  return reference === name || reference.startsWith(`${name}:`) || reference.startsWith(`${name}@`);
}

async function extractNpmTarball(
  locator: Extract<ArtifactLocator, { kind: "npm-tarball" }>,
): Promise<ExtractedCatalog> {
  const source = await runBuffer("tar", ["-xOf", locator.path, NPM_BUNDLED_CATALOG_ENTRY]);
  return catalogFromSealedBytes(source, locator);
}

async function extractOciImage(
  locator: Extract<ArtifactLocator, { kind: "oci-image" }>,
  docker: DockerCommandRunner,
): Promise<ExtractedCatalog> {
  if (!referenceMatchesImage(locator.reference, locator.image)) {
    throw new BundledCatalogExtractError(
      "unreadable",
      "oci image reference does not match the declared image name",
    );
  }
  const directory = await mkdtemp(join(tmpdir(), "bundled-catalog-oci-"));
  const dest = join(directory, BUNDLED_MODEL_CATALOG_ARTIFACT);
  let containerId: string | undefined;
  let primaryError: unknown;
  let cleanupError: unknown;
  let result: ExtractedCatalog | undefined;
  try {
    containerId = (
      await docker(["create", "--platform", locator.platform, locator.reference])
    ).trim();
    if (containerId.length === 0) {
      throw new BundledCatalogExtractError(
        "unreadable",
        "docker create did not return a container id",
      );
    }
    await docker(["cp", `${containerId}:${IMAGE_BUNDLED_CATALOG_ENTRY}`, dest]);
    const source = await readFile(dest);
    result = await catalogFromSealedBytes(source, locator);
  } catch (error) {
    primaryError = error;
  } finally {
    if (containerId !== undefined && containerId.length > 0) {
      try {
        await docker(["rm", containerId]);
      } catch (error) {
        cleanupError = error;
      }
    }
    await rm(directory, { force: true, recursive: true });
  }
  if (primaryError !== undefined) {
    if (
      cleanupError !== undefined &&
      primaryError instanceof Error &&
      primaryError.cause === undefined
    ) {
      primaryError.cause = cleanupError;
    }
    throw primaryError;
  }
  if (cleanupError !== undefined) {
    const detail = cleanupError instanceof Error ? cleanupError.message : "unknown error";
    throw new BundledCatalogExtractError("unreadable", `docker rm failed: ${detail}`);
  }
  if (result === undefined) {
    throw new BundledCatalogExtractError("unreadable", "oci catalog extraction produced no result");
  }
  return result;
}

export async function extractBundledCatalog(
  locator: ArtifactLocator,
  options: ExtractBundledCatalogOptions = {},
): Promise<ExtractedCatalog> {
  switch (locator.kind) {
    case "npm-tarball":
      return extractNpmTarball(locator);
    case "oci-image":
      return extractOciImage(locator, options.docker ?? defaultDocker);
    default: {
      const exhaustive: never = locator;
      throw exhaustive;
    }
  }
}

export function assertArtifactMatchesGroup(
  extracted: ExtractedCatalog,
  binding: ReleaseBinding,
): void {
  if (extracted.revision !== binding.revision) {
    throw new BundledCatalogExtractError(
      "mismatch",
      "artifact revision does not match the release group",
    );
  }
  if (extracted.digest !== binding.digest) {
    throw new BundledCatalogExtractError(
      "mismatch",
      "artifact digest does not match the release group",
    );
  }
}
