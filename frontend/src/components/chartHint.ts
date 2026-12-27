export type Values = Record<string, string>;

// Keep the accessible name and the touch selection on the original chart control.
export function chartHint(heading: string, values: Values) {
  return { 'data-chart-hint': heading, 'data-chart-values': JSON.stringify(values) };
}
