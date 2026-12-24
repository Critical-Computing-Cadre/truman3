import { describe, expect, it } from "vitest";
import { parseBeats } from "./beats.ts";
import { parsePersonas } from "./personas.ts";
import { parseScenarios } from "./scenarios.ts";

// A problem in a YAML file says which line it's on, as one in a sheet says which row.
describe("the line of a problem", () => {
  it("is given for a beat", () => {
    const [issue] = parseBeats(`beats:
  - id: oops
    when:
      time: soon
    do: { by: ann, reply: hi }
`).issues;
    expect(issue).toMatchObject({ file: "beats.yaml", line: 4 });
  });

  it("is given for a scenario's step, and for a key that isn't allowed", () => {
    const { issues } = parseScenarios(`scenarios:
  - name: Broken
    steps:
      - at: "0:01"
        likes: p1
`);
    expect(issues.map(({ line }) => line)).toContain(5);
    expect(issues.every(({ file }) => file === "scenarios.yaml")).toBe(true);
  });

  it("is given for a persona", () => {
    const { issues } = parsePersonas(`personas:
  - id: quiet
    nonsense: true
`);
    expect(issues.map(({ line }) => line)).toContain(3);
  });
});
