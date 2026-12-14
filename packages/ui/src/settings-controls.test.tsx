import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChoiceRow, SwitchRow } from "./settings-controls.tsx";

describe("a settings page's switches and choices", () => {
  afterEach(cleanup);

  it("a switch says whether it's on, and pressing it asks to turn it off", () => {
    const onChange = vi.fn();
    render(<SwitchRow label="Likes" hint="When someone likes your post" on onChange={onChange} />);
    const toggle = screen.getByRole("switch", { name: "Likes" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("When someone likes your post")).toBeTruthy();
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("a switch that's off asks to turn it on", () => {
    const onChange = vi.fn();
    render(<SwitchRow label="Sounds" hint={null} on={false} onChange={onChange} />);
    const toggle = screen.getByRole("switch", { name: "Sounds" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("a choice shows the one chosen, and choosing another passes it on", () => {
    const onChange = vi.fn();
    render(
      <ChoiceRow
        label="Who can message you"
        hint={null}
        options={["Everyone", "People you follow", "No one"]}
        value="People you follow"
        onChange={onChange}
      />,
    );
    const choice = screen.getByRole("combobox", { name: "Who can message you" });
    expect((choice as HTMLSelectElement).value).toBe("People you follow");
    fireEvent.change(choice, { target: { value: "No one" } });
    expect(onChange).toHaveBeenCalledWith("No one");
  });

  it("says when a change didn't save", () => {
    render(
      <SwitchRow
        label="Likes"
        hint={null}
        on
        onChange={() => {}}
        error="That didn't save. Try again."
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe("That didn't save. Try again.");
  });
});
