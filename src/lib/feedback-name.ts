// One rule for review link forms and their API, including older open tabs.
export function feedbackName(value: unknown): string {
  if (typeof value !== "string") return "";
  const name = value.trim().replace(/\s+/g, " ");
  const words = name.split(" ").filter(word => /\p{L}/u.test(word));
  if (words.length < 2 || /^(reviewer|anonymous|unknown|no name|internal reviewer|external reviewer|first last|first and last name)$/i.test(words.join(" "))) return "";
  return name;
}

export const NAME_REQUIRED = "Enter your first and last name to send feedback.";
