import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  USAGE_EVENT_NAMES,
  USAGE_EVENT_SURFACE_ONLY,
  type UsageEventName,
  type UsageEventSurface,
} from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const GUIDE = readFileSync(join(REPO_ROOT, "guides/privacy.md"), "utf8");
const CORE_SRC = join(REPO_ROOT, "packages/core/src");
const BOT_SURFACES: readonly UsageEventSurface[] = ["cli", "telegram-self-hosted"];
const EVENT_NAMES: ReadonlySet<string> = new Set(USAGE_EVENT_NAMES);

function section(heading: string): string {
  const start = GUIDE.indexOf(`\n${heading}\n`);
  if (start === -1) return "";
  const rest = GUIDE.slice(start + heading.length + 2);
  const end = rest.search(/^#{1,3} /mu);
  return end === -1 ? rest : rest.slice(0, end);
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

function botMaySend(event: UsageEventName): boolean {
  const only = USAGE_EVENT_SURFACE_ONLY[event];
  return only === undefined || only.some((surface) => BOT_SURFACES.includes(surface));
}

function recordedEvents(): UsageEventName[] {
  const found = new Set<UsageEventName>();
  for (const file of sourceFiles(CORE_SRC)) {
    for (const match of readFileSync(file, "utf8").matchAll(/\bname: "([a-z_]+)"/gu)) {
      const name = match[1] ?? "";
      if (EVENT_NAMES.has(name)) found.add(name as UsageEventName);
    }
  }
  return [...found].filter(botMaySend).sort();
}

const BOT_EVENTS = section("### Terminal app and self-hosted bot usage events");
const LISTED = new Set(
  BOT_EVENTS.split("\n")
    .filter((line) => line.startsWith("| `"))
    .map((line) => /^\| `([a-z_]+)`/u.exec(line)?.[1] ?? ""),
);

describe("privacy guide: terminal app and self-hosted bot usage events", () => {
  it("lists every usage event the bot's code records", () => {
    const recorded = recordedEvents();

    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded.filter((event) => !LISTED.has(event))).toEqual([]);
  });

  it("lists only events the terminal app or the self-hosted bot may send", () => {
    expect(LISTED.size).toBeGreaterThan(0);
    for (const event of LISTED) {
      expect(EVENT_NAMES.has(event), event).toBe(true);
      expect(botMaySend(event as UsageEventName), event).toBe(true);
    }
  });
});
