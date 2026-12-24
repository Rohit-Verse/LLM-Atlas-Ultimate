import { render, screen } from "@/components/test-render";
import { describe, expect, it } from "vitest";
import { Header } from "./header";

describe("the bar over the work", () => {
  it("shows the name while it is not being changed", () => {
    render(<Header title="Trip to Lisbon" field={false} menu={<i />} />);
    expect(screen.getByRole("button", { name: "Trip to Lisbon" })).toBeTruthy();
  });

  it("puts the field in its place while it is", () => {
    render(<Header title="Trip to Lisbon" field={<input aria-label="Chat name" />} menu={<i />} />);
    expect(screen.getByLabelText("Chat name")).toBeTruthy();
    expect(screen.queryByText("Trip to Lisbon")).toBeNull();
  });
});
