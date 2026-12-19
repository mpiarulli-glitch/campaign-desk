import type { Deal, Pipeline } from "./model";
// Verified against the MEG location. IDs keep the scope stable if a pipeline is renamed.
export const SALES_PIPELINE_IDS = [
  "I23fwOuvtpASMlY9jTvx", // Luis Gomez
  "peAg8Y8Rrypkiv3Wvg1J", // Jaycob Forrest
  "EwOFhpvvJyRCpXbtFOc2", // Jorge Ventura
  "rUbCd03jTVWYckVp8TNy", // Chris Evans
  "v6of95TblAEu7K2EqSs5", // Jason Lucaci
  "X56DVeJ9R1R4FKGodo1I", // Lauren York
] as const;
const allowed = new Set<string>(SALES_PIPELINE_IDS);
export const salesPipelines = (pipelines: Pipeline[]) =>
  SALES_PIPELINE_IDS.flatMap((id) => pipelines.filter((p) => p.id === id));
export const salesOpenDeals = (deals: Deal[]) =>
  deals.filter((d) => d.status === "open" && allowed.has(d.pipelineId));
