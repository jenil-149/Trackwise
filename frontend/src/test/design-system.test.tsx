import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DesignSystemPreview } from "@/components/design-system-preview";

describe("DesignSystemPreview", () => {
  it("renders finalized Greenish Cyan token swatches and preview lifecycle states", () => {
    render(<DesignSystemPreview />);

    expect(screen.getByText("--accent")).toBeInTheDocument();
    expect(screen.getByText("Greenish Cyan / Mineral Teal")).toBeInTheDocument();
    expect(screen.getByText("L: #0f766e / D: #2dd4bf")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "loading" }));
    expect(screen.getByRole("status", { name: "Loading preview" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "empty" }));
    expect(screen.getByText("No due actions in queue")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "error" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to reach analysis service");
  });
});
