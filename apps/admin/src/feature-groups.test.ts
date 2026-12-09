import { FEATURE_KEYS } from "@truman3/core";
import { describe, expect, it } from "vitest";
import { featureGroups } from "./feature-groups.ts";

describe("the groups Settings shows features in", () => {
  it("puts every feature in exactly one group", () => {
    const shown = featureGroups().flatMap(({ keys }) => keys);
    expect([...shown].sort()).toEqual([...FEATURE_KEYS].sort());
  });
});
