import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { DesignSystemPreview } from "@/components/design-system-preview";
import { ThemeControl } from "@/components/theme-control";

describe("DesignSystemPreview", () => {
  it("renders Sky & Canvas token swatches and preview lifecycle states", () => {
    render(<DesignSystemPreview />);

    expect(screen.getByText("--primary")).toBeInTheDocument();
    expect(screen.getByText("Primary CTA fill (black label)")).toBeInTheDocument();
    expect(screen.getByText("L: #9dd2ff / D: #9dd2ff")).toBeInTheDocument();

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

describe("nextConfig security headers", () => {
  it("defines baseline security headers on all routes", async () => {
    expect(nextConfig.headers).toBeDefined();
    const rules = await nextConfig.headers!();
    expect(rules[0].source).toBe("/(.*)");
    const byKey = Object.fromEntries(rules[0].headers.map((h) => [h.key, h.value]));
    expect(byKey["X-Content-Type-Options"]).toBe("nosniff");
    expect(byKey["X-Frame-Options"]).toBe("DENY");
    expect(byKey["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
  });
});
