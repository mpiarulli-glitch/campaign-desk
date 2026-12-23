/** A name is required for every public feedback submission, not just approvals. */
export function feedbackName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  if (
    name.length > 120 ||
    name.split(" ").length < 2 ||
    /^(reviewer|anonymous|unknown|guest)(\s|$)/i.test(name) ||
    !name.split(" ").every((part) => /\p{L}/u.test(part))
  )
    return null;
  return name;
}
export const FEEDBACK_NAME_ERROR =
  "Enter your first and last name before sending feedback.";
