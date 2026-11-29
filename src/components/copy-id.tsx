"use client";

import { useState } from "react";
import { Icon } from "./icons";

// Shows a long opaque id (e.g. a cuid) in a readable, middle-truncated chip.
// Hover reveals the full value; click copies it to the clipboard.

function shorten(value: string): string {
  if (value.length <= 14) return value;
  return `${value.slice(0, 6)}…${value.slice(-6)}`;
}

export function CopyId({
  value,
  kind = "ID",
}: {
  value: string;
  kind?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard?.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard blocked — the full value is still visible on hover */
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      title={`${kind}: ${value}\nClick to copy`}
      className="copy-id"
      aria-label={`${kind} ${value}. Click to copy.`}
    >
      <span>{shorten(value)}</span>
      <span className="copy-id-hint" aria-hidden="true">
        {copied ? (
          <>
            <Icon name="check" size={12} /> copied
          </>
        ) : (
          <>
            <Icon name="copy" size={12} /> copy
          </>
        )}
      </span>
    </button>
  );
}