import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadStudyFolder } from "./load.ts";

// The guide teaches by example, and people copy its examples into their own studies. So each one
// is checked here the way a study is checked: put into the study it says it comes from, and read.
// An example that's wrong fails here, before anyone pastes it.

const ROOT = path.resolve(import.meta.dirname, "../../..");
const GUIDE = path.join(ROOT, "apps/site/guide");
const folders: string[] = [];

afterAll(() => {
  for (const folder of folders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** The YAML examples on a guide page, in order. */
function examples(page: string) {
  const text = readFileSync(path.join(GUIDE, page), "utf8");
  // Some sit inside a numbered step, so they're indented.
  return [...text.matchAll(/^( *)```yaml\n([\s\S]*?)\n *```/gm)].map(([, indent, body]) =>
    (body as string)
      .split("\n")
      .map((line) => line.slice((indent as string).length))
      .join("\n"),
  );
}

/** What's wrong with a study, once one of its files is replaced by an example. */
function problemsWith(
  study: string,
  file: string,
  example: string,
  change?: (dir: string) => void,
) {
  const dir = mkdtempSync(path.join(tmpdir(), "truman-guide-"));
  folders.push(dir);
  cpSync(path.join(ROOT, "studies", study), dir, { recursive: true });
  writeFileSync(path.join(dir, file), `${example}\n`);
  change?.(dir);
  return loadStudyFolder(dir)
    .issues.filter(({ severity }) => severity === "error")
    .map(({ file: where, message }) => `${where ?? ""}: ${message}`);
}

/** The one example on a page with this in it. */
function example(page: string, having: string) {
  const found = examples(page).filter((block) => block.includes(having));
  expect(found, `${page} should have one example with "${having}"`).toHaveLength(1);
  return found[0] as string;
}

describe("the guide's examples work as written", () => {
  it("Making things happen: a first beat, in the Classic sample", () => {
    const first = example("beats.md", "id: welcome");
    expect(problemsWith("starters/classic", "beats.yaml", first as string)).toEqual([]);
  });

  it("Making things happen: beats in a stream's chat, in the Live stream sample", () => {
    const chat = example("beats.md", "id: hello-back");
    expect(problemsWith("starters/live-stream", "beats.yaml", chat)).toEqual([]);
  });

  it("Making things happen: moderation in a stream's chat, in the Live stream sample", () => {
    const moderation = example("beats.md", "id: slow-down");
    expect(problemsWith("starters/live-stream", "beats.yaml", moderation)).toEqual([]);
  });

  it("Making things happen: the scene, in the bystander example it's cut down from", () => {
    const scene = example("beats.md", "id: sam-defends");
    // The example's own tests and personas are about beats the cut-down scene leaves out.
    const withoutItsTests = (dir: string) => {
      rmSync(path.join(dir, "scenarios.yaml"));
      rmSync(path.join(dir, "personas.yaml"));
    };
    expect(
      problemsWith("examples/bystander", "beats.yaml", scene as string, withoutItsTests),
    ).toEqual([]);
  });

  it("Making things happen: a question in the moment, added to the scene it follows", () => {
    const scene = example("beats.md", "id: sam-defends");
    const asking = example("beats.md", "id: after-jake");
    // The question waits for a reply under Jake's comment, which the scene makes.
    const together = `${scene}\n${asking.replace(/^beats:\n/, "")}`;
    const withoutItsTests = (dir: string) => {
      rmSync(path.join(dir, "scenarios.yaml"));
      rmSync(path.join(dir, "personas.yaml"));
    };
    expect(problemsWith("examples/bystander", "beats.yaml", together, withoutItsTests)).toEqual([]);
  });

  it("Making things happen: a question after a video, in a study with that video", () => {
    const asking = example("beats.md", "participant: watch");
    expect(problemsWith("starters/video-platform", "beats.yaml", `beats:\n${asking}`)).toEqual([]);
  });

  it("Making things happen: a wrong name is caught, as the page says it is", () => {
    const first = example("beats.md", "id: welcome");
    const wrong = (first as string).replace("actor: grace_o", "actor: nobody_here");
    expect(problemsWith("starters/classic", "beats.yaml", wrong).join("\n")).toContain("welcome");
  });

  it("Making things happen: the decision point, in a study with the conditions it names", () => {
    const decide = example("beats.md", "id: day-2");
    // The Classic sample has one condition. The example re-randomizes people out of one into two
    // others that nobody starts in, and runs for longer than the two days it waits.
    const withItsConditions = (dir: string) => {
      const file = path.join(dir, "study.yaml");
      const settings = readFileSync(file, "utf8")
        .replace(
          "arms: [{ key: control }]",
          "arms: [{ key: gentle-nudge }, { key: strong-nudge, weight: 0 }, { key: peer-nudge, weight: 0 }]",
        )
        .replace(/^length: .*$/m, "length: { days: 4 }");
      expect(settings).toContain("gentle-nudge");
      expect(settings).toContain("days: 4");
      writeFileSync(file, settings);
    };
    expect(
      problemsWith("starters/classic", "beats.yaml", decide as string, withItsConditions),
    ).toEqual([]);
    // And it's really being checked: without those conditions, it's refused.
    expect(problemsWith("starters/classic", "beats.yaml", decide as string).join("\n")).toContain(
      "gentle-nudge",
    );
  });

  it("Testing a study: the scenario, in the bystander example", () => {
    const scenario = example("testing.md", "scenarios:");
    expect(problemsWith("examples/bystander", "scenarios.yaml", scenario as string)).toEqual([]);
  });

  it("Testing a study: the persona, in the bystander example", () => {
    const persona = example("testing.md", "personas:");
    expect(problemsWith("examples/bystander", "personas.yaml", persona as string)).toEqual([]);
  });
});
