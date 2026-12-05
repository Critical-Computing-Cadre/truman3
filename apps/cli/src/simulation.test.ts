import { describe, expect, it } from "vitest";
import {
  databaseNameOf,
  mayDrop,
  missingDatabaseMessage,
  simulationDatabaseUrl,
} from "./simulation.ts";

describe("the simulation copy's database", () => {
  it("is the same server and login as DATABASE_URL, with _simulation on the name", () => {
    expect(simulationDatabaseUrl("postgres://u:p@h:5432/truman")).toBe(
      "postgres://u:p@h:5432/truman_simulation",
    );
    expect(simulationDatabaseUrl("postgres://u:p@h:5432/truman?sslmode=require")).toBe(
      "postgres://u:p@h:5432/truman_simulation?sslmode=require",
    );
  });

  it("isn't made from an address that's already one, or that names no database", () => {
    expect(() => simulationDatabaseUrl("postgres://u:p@h:5432/truman_simulation")).toThrow(
      "already",
    );
    expect(() => simulationDatabaseUrl("postgres://u:p@h:5432/")).toThrow("database");
  });

  it("says what's wrong with a name it can't add to, before anything is made", () => {
    for (const url of ["postgres://u:p@h:5432/My-Truman", "postgres://u:p@h:5432/truman-3"]) {
      expect(() => simulationDatabaseUrl(url)).toThrow(
        "lowercase letters, numbers and underscores",
      );
    }
  });

  it("is only dropped if its name ends in _simulation, and is plain enough to quote", () => {
    expect(databaseNameOf("postgres://u:p@h:5432/truman_simulation")).toBe("truman_simulation");
    expect(mayDrop("truman_simulation")).toBe(true);
    expect(mayDrop("truman")).toBe(false);
    expect(mayDrop("truman_simulation_old")).toBe(false);
    expect(mayDrop('x"; drop database truman; --_simulation')).toBe(false);
    expect(mayDrop("_simulation")).toBe(false);
  });
});

describe("when DATABASE_URL's own database isn't there", () => {
  it("says which database to make, for Postgres's 3D000", () => {
    const said = missingDatabaseMessage({ code: "3D000" }, "postgres://u:p@h:5432/truman_lab");
    expect(said).toContain("The database truman_lab");
    expect(said).toContain("createdb truman_lab");
  });

  it("leaves every other error to be thrown as it is", () => {
    expect(missingDatabaseMessage({ code: "28P01" }, "postgres://u:p@h:5432/truman")).toBe(
      undefined,
    );
    expect(missingDatabaseMessage(new Error("boom"), "postgres://u:p@h:5432/truman")).toBe(
      undefined,
    );
  });
});
