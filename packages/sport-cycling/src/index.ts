export {
  calculateCyclingZones,
  cyclingPowerZoneBounds,
  cyclingPowerZoneForWatts,
  ZONE_DESCRIPTIONS,
} from "./zones.js";
export type { CyclingPowerZone, CyclingPowerZoneBounds, CyclingZoneDisplay } from "./zones.js";

export {
  selectPeriodizationModel,
  computeTotalWeeks,
  BUILD_RECOVERY_RATIOS,
  TAPER_WEEKS,
  PHASE_TEMPLATES,
  VOLUME_PROGRESSION,
  INTENSITY_DISTRIBUTIONS,
  VOLUME_TIERS,
  VOLUME_TIER_MAPPING,
} from "./periodization.js";
export type { PeriodizationModel } from "./periodization.js";

export { assessGoalFeasibility } from "./feasibility.js";
export type { FeasibilityInput, FeasibilityResult } from "./feasibility.js";

export { getSampleWeek } from "./templates.js";
export type { SampleWorkout, WorkoutType } from "./templates.js";

export { buildPlanSkeleton, type BuildPlanSkeletonOptions } from "./plan-builder.js";

export {
  serializeIntervalsWorkout,
  serializeIntervalsWorkoutSteps,
  intervalsWorkoutInputSchema,
  InvalidWorkoutError,
} from "./intervals-serializer.js";
export type { IntervalsWorkoutInput, IntervalsWorkoutSteps } from "./intervals-serializer.js";

export * from "./schemas.js";

export { cyclingSport, CYCLING_VOCABULARY } from "./sport.js";
export { cyclingWorkoutPreparation } from "./workout-change-set-tool.js";
export { CYCLING_PRESCRIPTION_CAPABILITY } from "./prescription-posture.js";
export type { PrescriptionCapability } from "./prescription-posture.js";
export { migrateCyclingLegacySections } from "./migrate.js";

export {
  cyclingReferenceAdapter,
  CYCLING_SUSTAINABILITY_ANCHORS,
} from "./reference/index.js";
