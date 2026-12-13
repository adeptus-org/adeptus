import { Schema } from "effect"

export const CaseId = Schema.Literals(["nested", "siblings", "owned", "projected", "grouped"])
export type CaseId = typeof CaseId.Type
