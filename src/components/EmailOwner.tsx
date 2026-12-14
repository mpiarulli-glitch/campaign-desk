"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  emailOwnerInitials,
  emailOwnerLabel,
  emailOwnerTone,
  ownerAssignChoices,
  ownerFilterChoices,
  type OwnerChoice,
} from "@/lib/email-owner";

function choiceSlug(value: string): string | null {
  if (value === "all") return null;
  if (!value || value === "unassigned") return "";
  return value;
}

export function OwnerChip({
  slug,
  compact = false,
}: {
  slug: string;
  compact?: boolean;
}) {
  const label = slug ? emailOwnerLabel(slug) : "Unassigned";
  const tone = slug ? emailOwnerTone(slug) : "";
  return (
    <span
      className={`eo-chip${slug ? "" : " is-unassigned"}${compact ? " is-compact" : ""}`}
      data-tone={tone || undefined}
      title={label}
      aria-label={label}
    >
      <span className="eo-mark" aria-hidden="true">
        {slug ? emailOwnerInitials(label) : "–"}
      </span>
      {compact ? null : <span className="eo-name">{label}</span>}
    </span>
  );
}

function ChoiceMark({ value }: { value: string }) {
  const slug = choiceSlug(value);
  if (slug === null) return <span className="eo-mark is-all" aria-hidden="true" />;
  return <OwnerChip slug={slug} compact />;
}

/**
 * One owner dropdown. Filter mode is All / Email Team / Unassigned.
 * Assign mode is the control that sets the account owner.
 */
export function OwnerFilter({
  mode,
  value,
  onChange,
  ariaLabel,
  disabled = false,
  align = "start",
}: {
  mode: "filter" | "assign";
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const choices: OwnerChoice[] = mode === "filter" ? ownerFilterChoices() : ownerAssignChoices();
  const current = choices.find((choice) => choice.value === value) ?? choices[0];

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div
      className={`eo-filter${mode === "assign" ? " is-assign" : ""}${align === "end" ? " is-end" : ""}`}
      ref={rootRef}
    >
      <button
        type="button"
        className="eo-filter-btn"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
      >
        <ChoiceMark value={current.value} />
        <span className="eo-filter-label">{current.label}</span>
      </button>
      {open ? (
        <ul className="eo-filter-list" id={listId} role="listbox" aria-label={ariaLabel}>
          {choices.map((choice) => (
            <li key={choice.value || "unassigned"} role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={choice.value === current.value}
                className={choice.value === current.value ? "is-on" : ""}
                onClick={() => {
                  onChange(choice.value);
                  setOpen(false);
                }}
              >
                <ChoiceMark value={choice.value} />
                <span>{choice.label}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
