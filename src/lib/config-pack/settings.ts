import type { PackFile } from "@/lib/config-pack/pack";

// The example pack's one file, `settings.json`: what an app's own pack files look like. Replace it with
// yours, one PackFile per file.

export interface ExampleSettings {
  /** Records scored below this need a second reviewer. */
  review_threshold: number;
  /** Days an unapproved draft is kept. */
  draft_retention_days: number;
  /** The categories a record may have, shown in this order. */
  categories: string[];
}

/**
 * Limits a pack cannot cross. They guard what people are shown, so they stay in code: a pack outside
 * them is refused, never clamped silently.
 */
export const SETTINGS_LIMITS = {
  review_threshold: { min: 0.5, max: 0.95 },
  draft_retention_days: { min: 1, max: 365 },
} as const;

const within = (value: unknown, limits: { min: number; max: number }) =>
  typeof value === "number" && Number.isFinite(value) && value >= limits.min && value <= limits.max;

export const SETTINGS_FILE: PackFile<ExampleSettings> = {
  file: "settings.json",
  problems(settings) {
    const problems: string[] = [];
    const { review_threshold: rt, draft_retention_days: dr } = SETTINGS_LIMITS;
    if (!within(settings.review_threshold, rt)) {
      problems.push(`review_threshold must be between ${rt.min} and ${rt.max}`);
    }
    if (!within(settings.draft_retention_days, dr) || !Number.isInteger(settings.draft_retention_days)) {
      problems.push(`draft_retention_days must be a whole number from ${dr.min} to ${dr.max}`);
    }
    const categories = settings.categories;
    if (!Array.isArray(categories) || !categories.length || categories.some((c) => typeof c !== "string" || !c.trim())) {
      problems.push("categories must be a list of names");
    } else if (new Set(categories).size !== categories.length) {
      problems.push("categories must not repeat a name");
    }
    return problems;
  },
};

export const EXAMPLE_PACK_FILES = { settings: SETTINGS_FILE };
