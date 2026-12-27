import { describe, expect, it } from "vitest";
import {
  ASSET_JOB_STATES,
  ASSET_SOURCE_ADAPTERS,
  UNIFIED_ASSET_PIPELINE_FEATURE_FLAG_ID,
} from "@plasius/asset-contracts";
import {
  ASSET_PIPELINE_FEATURE_FLAG_ID,
  PIPELINE_STATES,
  assertPipelineTransition,
  canTransitionAssetJob,
  createAssetPipelinePlan,
} from "../src/index.js";

describe("asset pipeline", () => {
  it("allows only explicit state transitions", () => {
    expect(canTransitionAssetJob("requested", "intake-uploaded")).toBe(true);
    expect(canTransitionAssetJob("requested", "promoted")).toBe(false);
    expect(canTransitionAssetJob("rolled-back", "requested")).toBe(false);
    expect(() => assertPipelineTransition({ from: "requested", to: "promoted", reason: "skip" })).toThrow(/Unsupported/);
    expect(assertPipelineTransition({ from: "requested", to: "failed", reason: "invalid source" })).toEqual({
      from: "requested",
      to: "failed",
      reason: "invalid source",
    });
  });

  it("creates approval-gated pipeline plans", () => {
    const plan = createAssetPipelinePlan({
      assetId: "eames-lounge-chair-ottoman",
      jobId: "job-1",
      sourceAdapter: "local-import",
    });

    expect(plan.promotionRequiresApproval).toBe(true);
    expect(plan.requiredStates).toContain("rendering-review");
  });

  it("preserves custom pipeline plan policy", () => {
    const plan = createAssetPipelinePlan({
      assetId: "eames-lounge-chair-ottoman",
      jobId: "job-2",
      sourceAdapter: "processor-retry",
      requiredStates: ["requested", "processed"],
      promotionRequiresApproval: false,
    });

    expect(plan.requiredStates).toEqual(["requested", "processed"]);
    expect(plan.promotionRequiresApproval).toBe(false);
  });
});

describe("pipeline runtime contract", () => {
  const input = { assetId: "asset-1", jobId: "job-1", sourceAdapter: "local-import" } as const;
  const retry = { ...input, sourceAdapter: "processor-retry" } as const;
  // Exercise untyped inputs, including malformed JSON fields and plain JS values.
  const plan = (value: unknown) => createAssetPipelinePlan(value as Parameters<typeof createAssetPipelinePlan>[0]);
  const transition = (value: unknown) => assertPipelineTransition(value as Parameters<typeof assertPipelineTransition>[0]);

  it("uses canonical vocabulary and freezes each default plan", () => {
    expect(ASSET_PIPELINE_FEATURE_FLAG_ID).toBe(UNIFIED_ASSET_PIPELINE_FEATURE_FLAG_ID);
    expect(PIPELINE_STATES).toEqual(ASSET_JOB_STATES);
    for (const sourceAdapter of ASSET_SOURCE_ADAPTERS) {
      const result = createAssetPipelinePlan({ ...input, sourceAdapter });
      expect(result.requiredStates).toEqual(ASSET_JOB_STATES.slice(0, 11));
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.requiredStates)).toBe(true);
      expect(result.promotionRequiresApproval).toBe(true);
    }
  });

  it("rejects malformed plans, identifiers and adapters with fixed errors", () => {
    for (const invalid of [null, undefined, [], 1, "asset"]) {
      expect(() => plan(invalid)).toThrow("Invalid asset pipeline plan.");
    }
    for (const field of ["assetId", "jobId", "sourceAdapter"]) {
      for (const bad of [undefined, null, "", " \t", 42, {}]) {
        expect(() => plan({ ...input, [field]: bad })).toThrow("Invalid asset pipeline " + field + ".");
      }
    }
    expect(() => plan({ ...input, sourceAdapter: "unknown" })).toThrow("Invalid asset pipeline sourceAdapter.");
  });

  it("checks transition shape, states and reason without echoing caller data", () => {
    const step = { from: "requested", to: "failed", reason: "cancelled" };
    for (const value of [null, undefined, [], {}, { ...step, from: "unknown" }, { ...step, to: Symbol() }]) {
      expect(() => transition(value)).toThrow(/^Unsupported asset pipeline transition\.$/);
    }
    for (const reason of [undefined, null, false, " ", "", {}]) {
      expect(() => transition({ ...step, reason })).toThrow("Invalid asset pipeline reason.");
    }
    const result = transition(step);
    step.reason = "changed";
    expect(result.reason).toBe("cancelled");
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("rejects invalid paths, including isolated unknown states and omitted approval", () => {
    for (const requiredStates of [
      null, [], "requested", {}, ["unknown"], Array(1), ["requested", "requested"],
      ["requested", "processed"], ["requested", "failed", "validated"],
      ["validated", "rejected", "processing"], ["processed", "processing"],
      ["approved", "promoting"], ["promoting", "promoted"], ["promoted"],
    ]) {
      expect(() => plan({ ...input, requiredStates })).toThrow("Invalid asset pipeline requiredStates.");
    }
  });

  it("only accepts an explicit processing-only retry when approval is false", () => {
    for (const promotionRequiresApproval of [null, 0, "false", false]) {
      expect(() => plan({ ...retry, promotionRequiresApproval })).toThrow("Invalid asset pipeline promotionRequiresApproval.");
    }
    for (const requiredStates of [["requested"], ["awaiting-approval", "approved", "promoting", "promoted"]]) {
      expect(() => plan({ ...retry, requiredStates, promotionRequiresApproval: false }))
        .toThrow("Invalid asset pipeline promotionRequiresApproval.");
    }
    expect(() => plan({ ...input, requiredStates: ["processing", "processed"], promotionRequiresApproval: false }))
      .toThrow("Invalid asset pipeline promotionRequiresApproval.");
    expect(() => plan({ ...retry, requiredStates: ["requested", "processed", "rendering-review"] }))
      .toThrow("Invalid asset pipeline requiredStates.");
    expect(canTransitionAssetJob("requested", "processed")).toBe(false);
  });

  it("copies legal partial paths and keeps the approval chain intact", () => {
    const requiredStates = ["processing", "processed"];
    const result = plan({ ...retry, requiredStates, promotionRequiresApproval: false });
    requiredStates.push("promoted");
    expect(result.requiredStates).toEqual(["processing", "processed"]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.requiredStates)).toBe(true);
    for (const path of [
      ["requested", "failed"], ["validated", "rejected"],
      ["awaiting-approval", "approved", "promoting", "promoted", "rolled-back"],
    ]) {
      expect(plan({ ...input, requiredStates: path }).requiredStates).toEqual(path);
    }
  });
});
