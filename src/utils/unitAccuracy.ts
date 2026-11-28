/**
 * Unit accuracy from a grade's block data. Shared by the workbook (unitContext)
 * and the gradeAction backend, which decides the stored value.
 */

/**
 * A graded block's accuracy as a 0..1 fraction.
 *
 * Blocks record a fraction (`correct / attempted`), while older grades hold a
 * 0..100 percentage, so both are accepted. `parseInt` must not be used here:
 * it reads 0.85 as 0, which silently turns most scores into zero.
 */
export function blockAccuracyFraction(value: unknown): number {
  const accuracy = Number(value);
  if (!Number.isFinite(accuracy) || accuracy <= 0) return 0;
  return accuracy > 1 ? accuracy / 100 : accuracy;
}

/** True when a block or mode recorded a usable score, including a score of 0. */
export function hasAccuracy(value: unknown): boolean {
  return value != null && value !== "" && Number.isFinite(Number(value));
}

/**
 * One block entry's score as a 0..1 fraction. Meaning association blocks
 * score per mode, so their score is the mean of the modes that have one.
 */
export function blockEntryAccuracy(entry: unknown): number {
  if (!entry || typeof entry !== "object") return 0;
  const block = entry as Record<string, any>;
  if (hasAccuracy(block.accuracy)) return blockAccuracyFraction(block.accuracy);
  const modes = ["learn", "easy", "hard"]
    .map((mode) => block[mode])
    .filter((mode) => mode && hasAccuracy(mode.accuracy));
  if (modes.length === 0) return 0;
  return modes.reduce((sum, mode) => sum + blockAccuracyFraction(mode.accuracy), 0) / modes.length;
}

/**
 * A unit's accuracy as a 0..100 percentage: the mean of the scored blocks and
 * practice modes in a grade's data.
 *
 * A completed block or mode that scored 0 counts as 0. It used to be skipped
 * (`accuracy` was tested for truthiness), so a block answered entirely wrong
 * dropped out of the average and raised the unit's accuracy instead of lowering it.
 * In-progress modes still count only once they have a non-zero score, as before.
 */
export function computeUnitAccuracy(data: unknown): number {
  let total = 0;
  let accuracy = 0;
  if (data && typeof data === "object") {
    Object.values(data as Record<string, any>).forEach((block) => {
      if (block?.complete === true && hasAccuracy(block?.accuracy)) {
        total++;
        accuracy += blockAccuracyFraction(block.accuracy);
      }
      ["learn", "easy", "hard"].forEach((mode) => {
        const m = block?.[mode];
        if (
          hasAccuracy(m?.accuracy) &&
          (m?.complete === true || Number(m.accuracy) > 0)
        ) {
          total++;
          accuracy += blockAccuracyFraction(m.accuracy);
        }
      });
    });
  }
  if (total === 0) return 0;
  return (accuracy / total) * 100;
}
