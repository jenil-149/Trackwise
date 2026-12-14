import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PublicSyncPanel } from "@/components/public-sync-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

describe("PublicSyncPanel", () => {
  it("discloses GraphQL public metadata scope and submits username sync cleanly", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        provider: "leetcode_public",
        status: "succeeded",
        cursor: "jenil_lc:2026-12-14T18:00:00Z",
        imported_count: 3,
        duplicate_count: 0,
        message: "Synced 3 public submission(s) for 'jenil_lc'.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PublicSyncPanel accessToken="token-abc" />);

    expect(
      screen.getByText(/Fetches up to 20 recent public submissions via LeetCode GraphQL/i),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Public LeetCode username"), {
      target: { value: "jenil_lc" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sync LeetCode submissions" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).username).toBe("jenil_lc");
    expect(
      await screen.findByText(
        /Synced 3 public submission\(s\) for 'jenil_lc'\. \(imported 3, duplicates skipped 0\)/i,
      ),
    ).toBeInTheDocument();

    vi.unstubAllGlobals();
  });
});
