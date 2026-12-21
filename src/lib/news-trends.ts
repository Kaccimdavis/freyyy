export type FredTrendMode = "level" | "monthly-change" | "yoy" | "quarterly" | "display-only";

export function trendDelta(values: number[], mode: FredTrendMode): number | null {
  if (values.some((value) => !Number.isFinite(value))) return null;
  if (mode === "display-only") return values.length >= 4 ? values.at(-1)! - values.at(-4)! : null;
  if (mode === "level") return values.length >= 4 ? values.at(-1)! - values.at(-4)! : null;
  if (mode === "monthly-change") {
    if (values.length < 7) return null;
    const changes = values.slice(1).map((value, index) => value - values[index]);
    const prior = changes.slice(-6, -3).reduce((sum, value) => sum + value, 0) / 3;
    const recent = changes.slice(-3).reduce((sum, value) => sum + value, 0) / 3;
    return recent - prior;
  }
  if (mode === "yoy") {
    if (values.length < 16) return null;
    const yoy = values.slice(-3).map((value, index) => {
      const prior = values[values.length - 15 + index];
      return prior > 0 ? (value / prior - 1) * 100 : NaN;
    });
    return Number.isFinite(yoy[2]) && Number.isFinite(yoy[0]) ? yoy[2] - yoy[0] : null;
  }
  if (mode === "quarterly") {
    if (values.length < 6) return null;
    const growth = values.slice(-4).map((value, index) => {
      const prior = values[values.length - 5 + index];
      return prior > 0 ? (value / prior - 1) * 100 : NaN;
    });
    return Number.isFinite(growth[3]) && Number.isFinite(growth[0]) ? growth[3] - growth[0] : null;
  }
  return null;
}
