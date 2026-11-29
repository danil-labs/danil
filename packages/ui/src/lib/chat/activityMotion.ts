export const ACTIVITY_MOTIONS = ["quantum", "trio", "leapfrog", "jellyTriangle"] as const;
export type ActivityMotion = (typeof ACTIVITY_MOTIONS)[number];

export const THINKING_VERBS = [
  "thinking",
  "pondering",
  "mulling",
  "connecting_dots",
  "ruminating",
  "distilling",
  "polishing",
  "scheming",
  "splitting_hairs",
  "plotting",
  "cooking",
  "kneading",
] as const;

export type ThinkingVerb = (typeof THINKING_VERBS)[number];

/** Consume all four LDRS motions before refilling; the displayed initial figure belongs to the first round. */
export function createActivityMotionCycle(random = Math.random, initial: ActivityMotion = "trio") {
  const shuffle = (): ActivityMotion[] => {
    const values: ActivityMotion[] = [...ACTIVITY_MOTIONS];
    for (let index = values.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [values[index], values[other]] = [values[other], values[index]];
    }
    return values;
  };
  let previous = initial;
  let remaining = shuffle().filter((value) => value !== initial);
  return {
    initial,
    next(): ActivityMotion {
      if (!remaining.length) {
        remaining = shuffle();
        if (remaining[0] === previous) {
          const other = 1 + Math.floor(random() * (remaining.length - 1));
          [remaining[0], remaining[other]] = [remaining[other], remaining[0]];
        }
      }
      previous = remaining.shift()!;
      return previous;
    },
  };
}
