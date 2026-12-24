import { describe, expect, it } from "vitest";
import { yamlLines } from "./yaml-lines.ts";

const FILE = `# What happens
beats:
  - id: first
    when:
      time: soon
  - id: second
    do:
      reply: Hello
      shout: true
`;

describe("the line of a problem in a YAML file", () => {
  const line = yamlLines(FILE);

  it("is where the value is", () => {
    expect(line({ path: ["beats", 0, "when", "time"] })).toBe(5);
  });

  it("is the key's line when its value starts on the next one", () => {
    expect(line({ path: ["beats", 0, "when"] })).toBe(4);
  });

  it("is what something missing is missing from", () => {
    expect(line({ path: ["beats", 1, "when"] })).toBe(6);
  });

  it("is the key that isn't allowed", () => {
    expect(line({ path: ["beats", 1, "do"], keys: ["shout"] })).toBe(9);
  });

  it("is the top of the file for a problem with all of it", () => {
    expect(line({ path: [] })).toBe(2);
  });

  it("isn't given for an empty file", () => {
    expect(yamlLines("")({ path: ["beats"] })).toBeUndefined();
  });

  it("follows an alias to where it's written", () => {
    const aliased = yamlLines("a: &x\n  time: soon\nb: *x\n");
    expect(aliased({ path: ["b", "time"] })).toBe(2);
  });
});
