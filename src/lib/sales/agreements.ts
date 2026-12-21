import {
  inRange,
  type Deal,
  type Pipeline,
  type Rep,
} from "./model";

export type AgreementDocument = {
  id: string;
  status: string[];
  deleted?: boolean;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  recipients?: { id?: string; role?: string; hasCompleted?: boolean }[];
};

export type AgreementCounts = {
  sent: number | null;
  signed: number | null;
  signRate: number | null;
};

export type AgreementSource = "documents" | "pipeline" | "unavailable";

export const DEFAULT_SENT_STAGE_NAMES = [
  "agreement sent",
  "contract sent",
  "proposal sent",
];
export const DEFAULT_SIGNED_STAGE_NAMES = [
  "agreement signed",
  "contract signed",
  "proposal signed",
];

const SENT_STATUSES = new Set(["sent", "viewed", "completed", "accepted"]);
const SIGNED_STATUSES = new Set(["completed", "accepted"]);

export function agreementSignRate(
  sent: number | null,
  signed: number | null,
): number | null {
  if (sent === null || signed === null || sent <= 0) return null;
  return (signed / sent) * 100;
}

export function agreementStageConfig() {
  const raw = process.env.GHL_AGREEMENT_STAGES_JSON?.trim();
  if (!raw)
    return {
      sentNames: DEFAULT_SENT_STAGE_NAMES,
      signedNames: DEFAULT_SIGNED_STAGE_NAMES,
      sentIds: [] as string[],
      signedIds: [] as string[],
    };
  const parsed = JSON.parse(raw) as {
    sent?: string[];
    signed?: string[];
    sentIds?: string[];
    signedIds?: string[];
  };
  const names = (values: string[] | undefined, fallback: string[]) =>
    (values?.length ? values : fallback).map((v) => v.trim().toLowerCase());
  return {
    sentNames: names(parsed.sent, DEFAULT_SENT_STAGE_NAMES),
    signedNames: names(parsed.signed, DEFAULT_SIGNED_STAGE_NAMES),
    sentIds: parsed.sentIds || [],
    signedIds: parsed.signedIds || [],
  };
}

export function matchAgreementStages(pipelines: Pipeline[]) {
  const config = agreementStageConfig();
  const sent = new Set(config.sentIds);
  const signed = new Set(config.signedIds);
  for (const pipeline of pipelines) {
    for (const stage of pipeline.stages) {
      const name = stage.name.trim().toLowerCase();
      if (config.sentNames.includes(name)) sent.add(stage.id);
      if (config.signedNames.includes(name)) signed.add(stage.id);
    }
  }
  return { sent, signed, configured: sent.size + signed.size > 0 };
}

function statuses(doc: AgreementDocument) {
  return (doc.status || []).map((s) => s.toLowerCase());
}

export function documentWasSent(doc: AgreementDocument) {
  return !doc.deleted && statuses(doc).some((s) => SENT_STATUSES.has(s));
}

export function documentWasSigned(doc: AgreementDocument) {
  return !doc.deleted && statuses(doc).some((s) => SIGNED_STATUSES.has(s));
}

export function documentOwner(
  doc: AgreementDocument,
  reps: Rep[],
): Rep | undefined {
  const ids = [
    doc.createdBy,
    ...(doc.recipients || [])
      .filter((r) => r.role === "user" && r.id)
      .map((r) => r.id),
  ].filter(Boolean) as string[];
  return reps.find((r) => r.userId && ids.includes(r.userId));
}

export function countsFromDocuments(
  docs: AgreementDocument[],
  reps: Rep[],
  start: string,
  end: string,
): Map<string, AgreementCounts> {
  const out = new Map<string, AgreementCounts>();
  for (const rep of reps) out.set(rep.slug, { sent: 0, signed: 0, signRate: null });
  for (const doc of docs) {
    if (!documentWasSent(doc)) continue;
    const when = doc.createdAt || doc.updatedAt;
    if (!inRange(when, start, end)) continue;
    const owner = documentOwner(doc, reps);
    if (!owner) continue;
    const row = out.get(owner.slug)!;
    row.sent = (row.sent || 0) + 1;
    if (documentWasSigned(doc)) row.signed = (row.signed || 0) + 1;
  }
  for (const row of out.values())
    row.signRate = agreementSignRate(row.sent, row.signed);
  return out;
}

export function countsFromPipeline(
  deals: Deal[],
  pipelines: Pipeline[],
  reps: Rep[],
  start: string,
  end: string,
): { counts: Map<string, AgreementCounts>; configured: boolean } {
  const stages = matchAgreementStages(pipelines);
  const counts = new Map<string, AgreementCounts>();
  for (const rep of reps)
    counts.set(rep.slug, {
      sent: stages.configured ? 0 : null,
      signed: stages.configured ? 0 : null,
      signRate: null,
    });
  if (!stages.configured) return { counts, configured: false };
  for (const deal of deals) {
    const owner = reps.find((r) => r.userId && r.userId === deal.assignedTo);
    if (!owner) continue;
    const changed = deal.lastStageChangeAt || deal.lastStatusChangeAt || deal.createdAt;
    if (!inRange(changed, start, end)) continue;
    const sent =
      stages.sent.has(deal.pipelineStageId) ||
      stages.signed.has(deal.pipelineStageId) ||
      deal.status === "won";
    const signed =
      stages.signed.has(deal.pipelineStageId) || deal.status === "won";
    if (!sent && !signed) continue;
    const row = counts.get(owner.slug)!;
    if (sent) row.sent = (row.sent || 0) + 1;
    if (signed) row.signed = (row.signed || 0) + 1;
  }
  for (const row of counts.values())
    row.signRate = agreementSignRate(row.sent, row.signed);
  return { counts, configured: true };
}

export function unavailableAgreements(reps: Rep[]) {
  return new Map(
    reps.map((rep) => [
      rep.slug,
      { sent: null, signed: null, signRate: null } satisfies AgreementCounts,
    ]),
  );
}
