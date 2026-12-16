import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PublicSyncPanel } from "@/components/public-sync-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

describe("PublicSyncPanel", () => {
  it("discloses public profile sync scope without GraphQL jargon and submits LeetCode ID cleanly", async () => {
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
      screen.getByText(/Connect your public LeetCode ID to import up to 20 recent submission outcomes/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/graphql/i)).toBeNull();

    fireEvent.change(screen.getByLabelText("Public LeetCode ID"), {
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

  it("hydrates last_synced_at without SSR/client timezone mismatch warnings", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const element = (
      <PublicSyncPanel
        accessToken="token-abc"
        initialState={{
          provider: "leetcode_public",
          status: "succeeded",
          cursor: "jenil_lc:2026-12-14T18:25:19Z",
          last_synced_at: "2026-12-14T18:25:19Z",
        }}
      />
    );
    const ssrHtml = renderToString(element);
    expect(ssrHtml).toContain("UTC");

    const container = document.createElement("div");
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    const { unmount } = render(element, { container, hydrate: true });

    expect(consoleError).not.toHaveBeenCalled();
    unmount();
    container.remove();
    consoleError.mockRestore();
  });
});
