import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Expo's build servers install the app with `npm ci`, which stops if package-lock.json no longer
// matches package.json. An update that changes one and not the other only shows up when a build
// fails, so this checks it here. The folder can be swapped, to show the test catching a mismatch.
const folder = process.env.MOBILE_PACKAGE_FOLDER ?? import.meta.dirname;
const read = (file: string) => JSON.parse(readFileSync(path.join(folder, file), "utf8"));

const manifest = read("package.json") as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
};
const lock = read("package-lock.json") as {
  packages: Record<string, { version?: string; dependencies?: Record<string, string> }>;
};
const root = lock.packages[""] as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

describe("the app's lockfile", () => {
  it("asks for what package.json asks for", () => {
    expect(root.dependencies ?? {}).toEqual(manifest.dependencies ?? {});
    expect(root.devDependencies ?? {}).toEqual(manifest.devDependencies ?? {});
  });

  it("has installed the exact version where package.json names one", () => {
    const exact = Object.entries({ ...manifest.dependencies, ...manifest.devDependencies }).filter(
      ([, wanted]) => /^\d+\.\d+\.\d+$/.test(wanted),
    );
    for (const [name, wanted] of exact) {
      expect({ name, version: lock.packages[`node_modules/${name}`]?.version }).toEqual({
        name,
        version: wanted,
      });
    }
  });

  it("uses each override everywhere it's installed", () => {
    for (const [name, wanted] of Object.entries(manifest.overrides ?? {})) {
      const installed = Object.entries(lock.packages)
        .filter(
          ([where]) => where === `node_modules/${name}` || where.endsWith(`/node_modules/${name}`),
        )
        .map(([, entry]) => entry.version);
      expect(installed.length).toBeGreaterThan(0);
      expect(new Set(installed)).toEqual(new Set([wanted]));
    }
  });
});
