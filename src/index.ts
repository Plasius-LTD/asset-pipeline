import {
  ASSET_JOB_STATES,
  UNIFIED_ASSET_PIPELINE_FEATURE_FLAG_ID,
  isAssetJobState,
  isAssetSourceAdapter,
  type AssetSourceAdapter,
} from "@plasius/asset-contracts";

export const ASSET_PIPELINE_PACKAGE = "@plasius/asset-pipeline";
export const ASSET_PIPELINE_FEATURE_FLAG_ID = UNIFIED_ASSET_PIPELINE_FEATURE_FLAG_ID;

export * from "./model-resolution.js";

/** Canonical job states, including terminal outcomes. */
export const PIPELINE_STATES = ASSET_JOB_STATES;

export type PipelineState = typeof PIPELINE_STATES[number];

export interface PipelineTransition {
  readonly from: PipelineState;
  readonly to: PipelineState;
  readonly reason: string;
}

export interface AssetPipelinePlan {
  readonly assetId: string;
  readonly jobId: string;
  readonly sourceAdapter: AssetSourceAdapter;
  readonly requiredStates: readonly PipelineState[];
  readonly promotionRequiresApproval: boolean;
}

const TRANSITIONS: ReadonlyMap<PipelineState, readonly PipelineState[]> = new Map([
  ["requested", ["intake-uploaded", "failed"]],
  ["intake-uploaded", ["validated", "failed"]],
  ["validated", ["processing", "rejected", "failed"]],
  ["processing", ["processed", "failed"]],
  ["processed", ["rendering-review", "failed"]],
  ["rendering-review", ["reviewed", "failed"]],
  ["reviewed", ["awaiting-approval", "rejected", "failed"]],
  ["awaiting-approval", ["approved", "rejected"]],
  ["approved", ["promoting", "rejected"]],
  ["promoting", ["promoted", "failed"]],
  ["promoted", ["rolled-back"]],
  ["rejected", []],
  ["failed", []],
  ["rolled-back", []],
]);

/** Check one direct edge, including failure and rollback paths. */
export function canTransitionAssetJob(from: PipelineState, to: PipelineState): boolean {
  return TRANSITIONS.get(from)?.includes(to) ?? false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertText(value: unknown, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError("Invalid asset pipeline " + field + ".");
  }
}

/** Return a frozen copy of a legal transition with a nonblank reason. */
export function assertPipelineTransition(transition: PipelineTransition): PipelineTransition {
  const step = { ...transition };
  if (!isRecord(transition) || !canTransitionAssetJob(step.from, step.to)) {
    throw new TypeError("Unsupported asset pipeline transition.");
  }
  assertText(step.reason, "reason");
  return Object.freeze(step);
}

const DEFAULT_STATES = Object.freeze([
  "requested",
  "intake-uploaded",
  "validated",
  "processing",
  "processed",
  "rendering-review",
  "reviewed",
  "awaiting-approval",
  "approved",
  "promoting",
  "promoted",
] as const);

function copyRequiredStates(states: readonly PipelineState[], adapter: AssetSourceAdapter): readonly PipelineState[] {
  const invalid = "Invalid asset pipeline requiredStates.";
  if (!Array.isArray(states) || states.length === 0 || states.length > PIPELINE_STATES.length) {
    throw new TypeError(invalid);
  }

  const path: PipelineState[] = [];
  const length = states.length;
  for (let index = 0; index < length; index++) {
    const state: unknown = states[index];
    if (!isAssetJobState(state) || path.includes(state)) {
      throw new TypeError(invalid);
    }
    const previous = path.at(-1);
    // This legacy retry lists milestones only. It never grants a direct state transition.
    const retryMilestones = adapter === "processor-retry" && length === 2 &&
      previous === "requested" && state === "processed";
    if (previous && !retryMilestones && !canTransitionAssetJob(previous, state)) {
      throw new TypeError(invalid);
    }
    if ((state === "promoting" || state === "promoted") && !path.includes("awaiting-approval")) {
      throw new TypeError(invalid);
    }
    path.push(state);
  }
  return Object.freeze(path);
}

/** Validate and freeze a plan. Only processing-only retries may opt out of approval. */
export function createAssetPipelinePlan(
  input: Omit<AssetPipelinePlan, "requiredStates" | "promotionRequiresApproval"> &
    Partial<Pick<AssetPipelinePlan, "requiredStates" | "promotionRequiresApproval">>
): AssetPipelinePlan {
  if (!isRecord(input)) {
    throw new TypeError("Invalid asset pipeline plan.");
  }
  const plan = { ...input };
  assertText(plan.assetId, "assetId");
  assertText(plan.jobId, "jobId");
  if (!isAssetSourceAdapter(plan.sourceAdapter)) {
    throw new TypeError("Invalid asset pipeline sourceAdapter.");
  }
  const { requiredStates: states = DEFAULT_STATES, promotionRequiresApproval = true } = plan;
  const requiredStates = copyRequiredStates(states, plan.sourceAdapter);
  const processingRetry = plan.sourceAdapter === "processor-retry" && requiredStates.at(-1) === "processed";
  if (typeof promotionRequiresApproval !== "boolean" || (!promotionRequiresApproval && !processingRetry)) {
    throw new TypeError("Invalid asset pipeline promotionRequiresApproval.");
  }
  return Object.freeze({ ...plan, requiredStates, promotionRequiresApproval });
}
