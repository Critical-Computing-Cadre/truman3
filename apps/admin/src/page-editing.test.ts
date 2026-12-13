import { describe, expect, it } from "vitest";
import { readEditing, writeEditing } from "./page-editing.ts";

describe("editing a page's file", () => {
  it("keeps a study's own terms file whole when it has --- rules and no front matter", () => {
    const file = "---\nSection one\n\n---\nSection two";
    const editing = readEditing(file, "own");
    expect(editing).toMatchObject({ title: "", text: file });
    expect(writeEditing(editing, "own")).toBe(file);
  });

  it("writes an own file back with only the edit, and no front matter it didn't have", () => {
    const editing = readEditing("Be kind.", "own");
    expect(writeEditing({ ...editing, text: "Be kinder." }, "own")).toBe("Be kinder.");
    const ruled = readEditing("---\nSection one\n---\nTwo", "own");
    expect(writeEditing({ ...ruled, text: `${ruled.text}\nThree` }, "own")).toBe(
      "---\nSection one\n---\nTwo\nThree",
    );
  });

  it("reads and writes an own file's title", () => {
    const editing = readEditing("---\ntitle: House rules\n---\nBe kind.", "own");
    expect(editing).toMatchObject({ title: "House rules", text: "Be kind." });
    expect(writeEditing(editing, "own")).toBe("---\ntitle: House rules\n---\nBe kind.");
    expect(writeEditing({ ...editing, title: "" }, "own")).toBe("Be kind.");
  });

  it("reads a written site page's front matter, and writes it shown", () => {
    const editing = readEditing("---\ntitle: About\nhide: true\n---\nHi", "site");
    expect(editing).toMatchObject({ title: "About", text: "Hi" });
    expect(writeEditing(editing, "site")).toBe("---\ntitle: About\n---\nHi");
  });

  it("leaves any other page's text as it is", () => {
    const file = "---\ntitle: X\n---\nHi";
    expect(writeEditing(readEditing(file, "plain"), "plain")).toBe(file);
  });
});
