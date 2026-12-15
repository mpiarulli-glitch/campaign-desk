export const SECTIONS = [
  { id: "strategy", label: "Strategy" },
  { id: "questionnaire", label: "Questionnaire" },
  { id: "brand", label: "Brand guide" },
  { id: "deliverables", label: "Deliverables" },
  { id: "designs", label: "Past designs" },
  { id: "inspiration", label: "Inspiration" },
] as const;

export type ClientSection = (typeof SECTIONS)[number]["id"];

export function clientSection(value: string) {
  return SECTIONS.find(section => section.id === value);
}

export function clientPage(clientId: string, section: ClientSection, period?: string) {
  const query = period ? `?period=${encodeURIComponent(period)}` : "";
  return `/admin/lifecycle/clients/${encodeURIComponent(clientId)}/${section}${query}`;
}
