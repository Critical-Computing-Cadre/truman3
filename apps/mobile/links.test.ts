import { describe, expect, it } from "vitest";
import { type ParsedLink, pageFor } from "./links.ts";

/**
 * A stand-in for expo-linking's `parse`, which needs a phone to load. It gives what that gives for
 * the links below: the scheme without its colon, the path without its leading slash, and for Expo
 * Go's links only what follows `/--/`.
 */
function parse(url: string): ParsedLink {
  const { protocol, hostname, pathname, searchParams } = new URL(url);
  const path = pathname.replace(/^\//, "").replace(/^--\//, "");
  return {
    scheme: protocol.replace(/:$/, ""),
    hostname: hostname || null,
    path: path || null,
    queryParams: Object.fromEntries(searchParams),
  };
}

const site = "https://commons.example.edu";
const page = (url: string | null, more: { siteUrl?: string; linkHosts?: string[] } = {}) =>
  pageFor(url, {
    siteUrl: more.siteUrl ?? site,
    linkHosts: more.linkHosts ?? ["commons.example.edu", "studies.example.org"],
    parse,
  });

describe("the page a link into the app opens", () => {
  it("is the site's page for the app's own kind of link, with what was asked", () => {
    expect(page("commons://join/bystander")).toBe(`${site}/join/bystander`);
    expect(page("commons://join/bystander?PROLIFIC_PID=abc&STUDY_ID=1")).toBe(
      `${site}/join/bystander?PROLIFIC_PID=abc&STUDY_ID=1`,
    );
    expect(page("commons://inbox")).toBe(`${site}/inbox`);
  });

  it("is the link itself when it's already at the site", () => {
    expect(page(`${site}/join/bystander?w=abc`)).toBe(`${site}/join/bystander?w=abc`);
    expect(page(site)).toBe(site);
    expect(page(`${site}/`)).toBe(`${site}/`);
  });

  it("is the link itself for a join link at another of this Truman's addresses", () => {
    expect(page("https://studies.example.org/join/bystander?w=abc")).toBe(
      "https://studies.example.org/join/bystander?w=abc",
    );
    expect(page("https://STUDIES.example.org/join/bystander")).toBe(
      "https://STUDIES.example.org/join/bystander",
    );
  });

  it("is nothing for a page that isn't a join link at another of its addresses", () => {
    expect(page("https://studies.example.org/admin/")).toBeNull();
    expect(page("https://studies.example.org/")).toBeNull();
  });

  it("is the page in the path for a link from Expo Go, whose host is the computer serving it", () => {
    expect(page("exp://192.168.1.20:8081/--/join/bystander?PROLIFIC_PID=abc")).toBe(
      `${site}/join/bystander?PROLIFIC_PID=abc`,
    );
    expect(page("exp://192.168.1.20:8081")).toBeNull();
  });

  it("is nothing when there's no link, or it names no page", () => {
    expect(page(null)).toBeNull();
    expect(page("")).toBeNull();
    expect(page("commons://")).toBeNull();
  });

  it("never opens an address that only begins like the site's", () => {
    // The site is opened inside the app, signed in, so nowhere else may be.
    expect(page("https://commons.example.edu.elsewhere.example/join/x")).not.toBe(
      "https://commons.example.edu.elsewhere.example/join/x",
    );
    expect(page("https://commons.example.edu@elsewhere.example/join/x")).not.toBe(
      "https://commons.example.edu@elsewhere.example/join/x",
    );
    expect(page("https://commons.example.education/")).toBeNull();
  });

  it("never opens another site's page as its own, whatever the link's host", () => {
    for (const url of ["https://elsewhere.example/join/x", "http://elsewhere.example/join/x"]) {
      const opened = page(url);
      expect(opened === null || opened.startsWith(`${site}/`)).toBe(true);
    }
  });

  it("opens nothing through a link when the app was built without a site", () => {
    expect(page("https://elsewhere.example/join/x", { siteUrl: "", linkHosts: [] })).toBeNull();
  });
});
