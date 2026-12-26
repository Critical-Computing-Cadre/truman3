// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FlowGate } from "./FlowGate.tsx";

const went = vi.hoisted(() => vi.fn());
// jsdom can't go anywhere, so this says where it would have. What it refuses is study-link.ts's own.
vi.mock("../study-link.ts", async (original) => {
  const { goToStudyLink } = await original<typeof import("../study-link.ts")>();
  return { goToStudyLink: (link: string | null) => goToStudyLink(link, went) };
});

/** The API, at one step of a study, answering whatever they press with this link. */
function at(step: "exit" | "consent", redirectUrl: string | null) {
  vi.stubGlobal("fetch", async (url: string) => {
    const answer =
      url === "/api/me/flow"
        ? { step, position: 0, pageText: "Words", site: { name: "Commons" } }
        : { finished: true, message: "You chose not to.", redirectUrl };
    return new Response(JSON.stringify(answer), { status: 200 });
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FlowGate />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  went.mockClear();
  vi.unstubAllGlobals();
});

describe("where a study sends someone", () => {
  const finish = async () =>
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
  const decline = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "I do not agree" }));
    fireEvent.click(await screen.findByRole("button", { name: "I don't want to take part" }));
  };

  it("is its survey, once they finish", async () => {
    at("exit", "https://survey.example.com/s");
    await finish();
    await vi.waitFor(() => expect(went).toHaveBeenCalledWith("https://survey.example.com/s"));
  });

  it("is never a script. They see that they're done", async () => {
    at("exit", "javascript:alert(1)");
    await finish();
    expect(await screen.findByText("Thank you!")).toBeTruthy();
    expect(went).not.toHaveBeenCalled();
  });

  it("is never a script when they decline. They see the study's message", async () => {
    at("consent", "javascript:alert(1)");
    await decline();
    expect(await screen.findByText("You chose not to.")).toBeTruthy();
    expect(went).not.toHaveBeenCalled();
  });
});
