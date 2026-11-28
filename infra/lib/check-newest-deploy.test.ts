import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// scripts/check-newest-deploy.sh decides whether an approved production deploy may go ahead
// (ADR 88). Here it runs in a made-up repository, where main moves on in different ways after the
// commit being deployed.

const SCRIPT = path.resolve(import.meta.dirname, "../../scripts/check-newest-deploy.sh");
const folders: string[] = [];

afterAll(() => {
  for (const folder of folders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** A repository with one commit, and a way to add more. */
function repository() {
  const dir = mkdtempSync(path.join(tmpdir(), "truman-newest-"));
  folders.push(dir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...args], {
      cwd: dir,
    })
      .toString()
      .trim();
  /** Writes these files, commits them, and returns the commit. */
  const commit = (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    git("add", "--all");
    git("commit", "--quiet", "--message", "A change");
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet", "--initial-branch", "main");
  const first = commit({ "apps/api/src/index.ts": "export {};\n", "README.md": "Truman.\n" });
  const check = (deploying: string, newest: string) => {
    const result = spawnSync("bash", [SCRIPT, deploying, newest], { cwd: dir });
    return { status: result.status, output: result.stdout.toString() };
  };
  return { git, commit, first, check };
}

describe("checking a production deploy is still the newest", () => {
  it("goes ahead when nothing has merged since", () => {
    const { first, check } = repository();
    expect(check(first, "main").status).toBe(0);
  });

  it("goes ahead when only docs have merged since", () => {
    const { first, commit, check } = repository();
    commit({ "docs/guides/coming-from-truman-2.md": "A guide.\n" });
    commit({ "README.md": "Truman 3.\n", "docs/adr/0001-a-decision.md": "Decided.\n" });
    const result = check(first, "main");
    expect(result.status).toBe(0);
    expect(result.output).toContain("only in docs");
  });

  it("stops when code has merged since", () => {
    const { first, commit, check } = repository();
    commit({ "apps/api/src/index.ts": "export const a = 1;\n" });
    const result = check(first, "main");
    expect(result.status).toBe(1);
    expect(result.output).toContain("A newer merge is waiting");
  });

  it("stops when code merged and then docs did", () => {
    const { first, commit, check } = repository();
    commit({ Dockerfile: "FROM node\n" });
    commit({ "docs/cloud.md": "How it runs.\n" });
    expect(check(first, "main").status).toBe(1);
  });

  // The workflow ignores *.md at the top only. The site's pages are Markdown, and they deploy.
  it("stops when a Markdown file outside docs has merged since", () => {
    const { first, commit, check } = repository();
    commit({ "apps/site/guide/flow.md": "A page of the site.\n" });
    expect(check(first, "main").status).toBe(1);
  });

  it("stops when the commit is no longer part of main", () => {
    const { git, first, commit, check } = repository();
    const dropped = commit({ "apps/api/src/index.ts": "export const a = 1;\n" });
    git("reset", "--quiet", "--hard", first);
    commit({ "docs/cloud.md": "How it runs.\n" });
    const result = check(dropped, "main");
    expect(result.status).toBe(1);
    expect(result.output).toContain("isn't part of main");
  });
});
