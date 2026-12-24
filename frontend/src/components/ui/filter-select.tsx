"use client";

import { CaretDown, Check } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";

export interface FilterSelectOption {
  value: string;
  label: string;
}

export function FilterSelect({
  id,
  label,
  value,
  options,
  onChange,
  compact = false,
  className = "",
}: {
  id?: string;
  label: string;
  value: string;
  options: FilterSelectOption[];
  onChange: (value: string) => void;
  compact?: boolean;
  className?: string;
}) {
  const autoId = useId();
  const triggerId = id ?? autoId;
  const listboxId = `${triggerId}-listbox`;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);

  const selected = options.find((opt) => opt.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function handleSelect(nextValue: string) {
    onChange(nextValue);
    setOpen(false);
  }

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        id={triggerId}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex w-full items-center justify-between gap-2 rounded-full border text-left font-[500] text-[var(--ink-black)] transition ${
          compact ? "min-h-[34px] px-3.5 py-1 text-[13px]" : "min-h-[44px] px-4 py-2 text-[14px]"
        } ${
          open
            ? "border-[var(--link)] bg-[var(--surface)] shadow-[0_0_0_3px_var(--ring),var(--shadow-card)]"
            : value
              ? "border-[var(--accent-border)] bg-[var(--brand-soft)] hover:bg-[var(--brand-muted)]"
              : "border-[var(--border)] bg-[var(--surface-chip)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)]"
        }`}
      >
        <span className="truncate">{selected?.label ?? ""}</span>
        <CaretDown
          size={compact ? 12 : 14}
          weight="bold"
          aria-hidden="true"
          className={`shrink-0 text-[var(--ink-icon)] transition-transform duration-150 ${
            open ? "rotate-180 text-[var(--link)]" : ""
          }`}
        />
      </button>

      {open ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={label}
          className={`tw-card absolute left-0 right-0 z-40 mt-2 max-h-64 overflow-y-auto rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-elevated)] p-1.5 shadow-[var(--shadow-elevated)] ${
            compact ? "min-w-[82px]" : "min-w-[180px]"
          }`}
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <li
                key={opt.value || "__all__"}
                role="option"
                aria-selected={active}
                tabIndex={0}
                onClick={() => handleSelect(opt.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleSelect(opt.value);
                  }
                }}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-full px-3.5 py-2 text-[13.5px] transition ${
                  active
                    ? "bg-[var(--brand-soft)] font-[540] text-[var(--link)]"
                    : "text-[var(--ink)] hover:bg-[var(--surface-chip)]"
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {active ? (
                  <Check size={14} weight="bold" className="shrink-0" aria-hidden="true" />
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
