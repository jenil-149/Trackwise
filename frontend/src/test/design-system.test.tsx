import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DesignSystemPreview } from "@/components/design-system-preview";
import { ThemeControl } from "@/components/theme-control";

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

describe("ThemeControl", () => {
  it("persists explicit theme choices and removes the key on system reset", () => {
    window.localStorage.clear();
    render(<ThemeControl />);

    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    expect(window.localStorage.getItem("color-scheme")).toBe("dark");
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: /System/i }));
    expect(window.localStorage.getItem("color-scheme")).toBeNull();
    expect(screen.getByRole("button", { name: /System/i })).toHaveAttribute("aria-pressed", "true");
  });

  it("does not throw when localStorage is unavailable", () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        return undefined;
      },
    });

    try {
      render(<ThemeControl />);
      fireEvent.click(screen.getByRole("button", { name: "Light" }));
      expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true");
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(window, "localStorage", originalDescriptor);
      }
    }
  });
});
