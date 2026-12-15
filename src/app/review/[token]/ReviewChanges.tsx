import { useEffect, useState } from "react";

type Item = {
  id: string;
  html_content: string;
  html_content_b?: string;
  media_url?: string | null;
  subjects?: { subject: string; preview_text: string }[];
  scheduled_send_at?: string | null;
};

async function fingerprint(input: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

// Compare only material displayed by this review link. Never request draft history
// or persist the token, rendered HTML, feedback, or subject text.
export function ReviewChanges({
  token,
  item,
  variant,
}: {
  token: string;
  item: Item;
  variant: string;
}) {
  const [changes, setChanges] = useState<string[]>([]);
  const content = variant === "b" ? item.html_content_b : item.html_content;
  const subjects = JSON.stringify(
    item.subjects?.map((s) => [s.subject, s.preview_text]) || [],
  );
  useEffect(() => {
    let cancelled = false;
    async function compare() {
      const key =
        "cd-review-" +
        (await fingerprint(JSON.stringify([token, item.id, variant])));
      const fields = [
        ["design or copy", JSON.stringify([content, item.media_url])],
        ["subject or preview text", subjects],
        ["send date", item.scheduled_send_at || ""],
      ];
      const current = await Promise.all(
        fields.map(([, value]) => fingerprint(value)),
      );
      if (cancelled) return;
      const old = JSON.parse(localStorage.getItem(key) || "null");
      if (Array.isArray(old) && old.length === fields.length) {
        setChanges(
          fields.filter((_, i) => old[i] !== current[i]).map(([name]) => name),
        );
      }
      localStorage.setItem(key, JSON.stringify(current));
    }
    void compare().catch(() => {}); // Private browsing may disable storage.
    return () => {
      cancelled = true;
    };
  }, [
    token,
    item.id,
    variant,
    content,
    subjects,
    item.scheduled_send_at,
    item.media_url,
  ]);
  return changes.length ? (
    <p className="cr-changes" role="status">
      Updated since you last opened this version on this browser —{" "}
      {changes.join(", ")}.
    </p>
  ) : null;
}
