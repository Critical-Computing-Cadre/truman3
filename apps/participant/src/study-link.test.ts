import { describe, expect, it, vi } from "vitest";
import { goToStudyLink } from "./study-link.ts";

describe("going where the study sends someone", () => {
  it("goes to a web address", () => {
    const go = vi.fn();
    expect(goToStudyLink("https://survey.example.com/s?id=1", go)).toBe(true);
    expect(go).toHaveBeenCalledExactlyOnceWith("https://survey.example.com/s?id=1");
  });

  // It would run on this site's own address, which the admin app shares.
  it.each(["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,x"])(
    "never goes to %j",
    (link) => {
      const go = vi.fn();
      expect(goToStudyLink(link, go)).toBe(false);
      expect(go).not.toHaveBeenCalled();
    },
  );

  it("goes nowhere without one", () => {
    const go = vi.fn();
    expect(goToStudyLink(null, go)).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });
});
