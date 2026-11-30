import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The API's image installs pnpm through corepack, pinned by hash, so a tampered download stops the
// build (and OpenSSF Scorecard counts it as pinned). Dependabot doesn't update that line, so this
// checks it still asks for the pnpm that package.json names.

const root = path.resolve(import.meta.dirname, "../..");
const dockerfile = readFileSync(path.join(root, "Dockerfile"), "utf8");
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
  packageManager: string;
};

describe("the API's Dockerfile", () => {
  it("installs package.json's pnpm through corepack, pinned by a sha512 hash", () => {
    const wanted = manifest.packageManager.replace(/\+.*$/, "");
    const pinned = /corepack install --global (pnpm@[^+\s]+)\+sha512\.([0-9a-f]+)/.exec(dockerfile);
    expect(pinned?.[1]).toBe(wanted);
    expect(pinned?.[2]).toMatch(/^[0-9a-f]{128}$/);
  });

  it("installs nothing with npm install, which Scorecard counts as unpinned", () => {
    expect(dockerfile).not.toMatch(/(^|[^p])npm (install|i) /m);
  });
});
