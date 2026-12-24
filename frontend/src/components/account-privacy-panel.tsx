"use client";

import { Trash } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { createClient } from "@/lib/supabase/client";
import type { AccountDeleteResponse } from "@/types/api";

export function AccountPrivacyPanel({ accessToken }: { accessToken: string }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const [deleteMode, setDeleteMode] = useState<"learning_data_only" | "full_account">(
    "learning_data_only",
  );
  const [confirmationText, setConfirmationText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteResult, setDeleteResult] = useState<AccountDeleteResponse | null>(null);

  function openDeleteDialog() {
    setDeleteError(null);
    setConfirmationText("");
    dialogRef.current?.showModal();
  }

  function closeDeleteDialog() {
    dialogRef.current?.close();
  }

  async function handleConfirmDelete(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (confirmationText.trim() !== "DELETE MY ACCOUNT") {
      setDeleteError('Type exact phrase "DELETE MY ACCOUNT" to confirm.');
      return;
    }

    setDeleting(true);
    setDeleteError(null);
    try {
      const result = await apiFetch<AccountDeleteResponse>(
        "/api/v1/me/delete-account",
        accessToken,
        {
          method: "POST",
          body: JSON.stringify({
            confirmation_text: "DELETE MY ACCOUNT",
            mode: deleteMode,
          }),
        },
      );
      setDeleteResult(result);
      closeDeleteDialog();

      if (result.auth_deleted) {
        const supabase = createClient();
        await supabase.auth.signOut();
        router.push("/login");
        router.refresh();
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Deletion request failed.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section
      aria-labelledby="privacy-controls-heading"
      className="tw-card space-y-4 p-6"
    >
      <div className="space-y-1">
        <h2
          id="privacy-controls-heading"
          className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
        >
          Account deletion
        </h2>
        <p className="max-w-[var(--measure-prose)] text-[length:var(--text-sm)] text-[var(--text-muted)]">
          Permanently clear your Trackwise learning records or delete your entire account. This
          action cannot be undone.
        </p>
      </div>

      <div>
        <button
          type="button"
          onClick={openDeleteDialog}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[var(--danger-soft)] px-5 py-2 text-[14px] font-[500] text-[var(--danger)] transition hover:opacity-90"
        >
          <Trash size={16} aria-hidden="true" />
          <span>Delete account data</span>
        </button>
      </div>

      {deleteResult ? (
        <div
          role={deleteResult.status === "partial_failure" ? "alert" : "status"}
          className={`space-y-2 rounded-[var(--radius-md)] border p-3.5 text-[length:var(--text-sm)] ${
            deleteResult.status === "partial_failure"
              ? "border-[var(--warn-border)] bg-[var(--warn-soft)] text-[var(--text)]"
              : "border-[var(--ok-border)] bg-[var(--ok-soft)] text-[var(--text)]"
          }`}
        >
          <p className="font-semibold">
            {deleteResult.status === "partial_failure"
              ? "Deletion completed with partial errors"
              : "Requested deletion completed"}
          </p>
          <p className="text-[length:var(--text-xs)] text-[var(--text-secondary)]">
            Cleared tables: {deleteResult.deleted_tables.length}
            {deleteResult.failed_steps.length > 0
              ? ` · Failed: ${deleteResult.failed_steps.join(", ")}`
              : ""}
          </p>
          <ul className="list-disc space-y-1 pl-4 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
            {deleteResult.limitations.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <dialog
        ref={dialogRef}
        aria-labelledby="delete-dialog-title"
        className="m-auto w-[min(92vw,30rem)] rounded-[var(--radius-md)] bg-[var(--surface-elevated)] p-7 text-[var(--ink)] shadow-[var(--shadow-elevated)]"
      >
        <h1
          id="delete-dialog-title"
          className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
        >
          Confirm account data deletion
        </h1>
        <p className="mt-2 text-[length:var(--text-sm)] text-[var(--text-secondary)]">
          This permanently removes your Trackwise records. External LeetCode submissions remain on
          LeetCode.
        </p>

        <form onSubmit={handleConfirmDelete} className="mt-4 space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-[length:var(--text-xs)] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Deletion scope
            </legend>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-sm)] bg-[var(--surface-chip)]/75 px-4 py-3 text-[14px] transition hover:bg-[var(--surface-chip)]">
              <input
                type="radio"
                name="delete-mode"
                value="learning_data_only"
                checked={deleteMode === "learning_data_only"}
                onChange={() => setDeleteMode("learning_data_only")}
                className="mt-1"
              />
              <span>Clear Trackwise learning history only (keep login credentials)</span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-sm)] bg-[var(--surface-chip)]/75 px-4 py-3 text-[14px] transition hover:bg-[var(--surface-chip)]">
              <input
                type="radio"
                name="delete-mode"
                value="full_account"
                checked={deleteMode === "full_account"}
                onChange={() => setDeleteMode("full_account")}
                className="mt-1"
              />
              <span>Delete all Trackwise records and revoke my login account</span>
            </label>
          </fieldset>

          <div className="space-y-1.5">
            <label
              htmlFor="delete-confirmation-input"
              className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
            >
              Type <code className="font-mono">DELETE MY ACCOUNT</code> to confirm
            </label>
            <input
              id="delete-confirmation-input"
              type="text"
              value={confirmationText}
              onChange={(e) => setConfirmationText(e.target.value)}
              placeholder="DELETE MY ACCOUNT"
              className="tw-input font-mono"
            />
          </div>

          {deleteError ? (
            <p role="alert" className="text-[length:var(--text-sm)] text-[var(--danger)]">
              {deleteError}
            </p>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button
              type="button"
              autoFocus
              onClick={closeDeleteDialog}
              className="tw-pill-chip min-h-[40px] px-5 py-2 text-[14px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={deleting || confirmationText.trim() !== "DELETE MY ACCOUNT"}
              className="min-h-[40px] rounded-full bg-[var(--danger)] px-5 py-2 text-[14px] font-[500] text-white transition hover:opacity-90 disabled:opacity-50"
            >
              {deleting ? "Deleting..." : "Confirm deletion"}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
