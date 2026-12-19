// utils/baseline.ts
// Rollende Baseline der eigenen Werte. Jeder Vergleich in der App ("HRV 12 % unter deinem
// Schnitt") läuft hierüber, damit überall dieselbe Definition gilt und nirgends gegen einen
// erfundenen Normwert verglichen wird.
//
// Median statt Mittelwert: eine einzelne Ausreissernacht soll die Bezugsgrösse nicht
// verschieben. Erst ab BASELINE_MIN_DAYS Datenpunkten gibt es überhaupt eine Baseline —
// davor zeigt components/BaselineHint.tsx den Aufbaufortschritt.
//
// Bewusst ohne React-Native-Importe, damit das Modul unter ts-jest läuft.

/** Ab so vielen Messwerten im Fenster gilt die Baseline als belastbar. */
export const BASELINE_MIN_DAYS = 5;

/** Bevorzugtes Fenster: die letzten 14 Tage. */
export const BASELINE_PREFERRED_DAYS = 14;

/** Erweitertes Fenster, falls die letzten 14 Tage zu wenige Messwerte enthalten. */
export const BASELINE_MAX_DAYS = 28;

export interface DatedValue {
  date: string;
  value: number | null | undefined;
}

export interface BaselineResult {
  /** Median der Werte im Fenster, oder null wenn die Datenbasis zu dünn ist. */
  median: number | null;
  /** Anzahl verwendeter Messwerte. */
  count: number;
  /** Benötigte Messwerte, bis eine Baseline entsteht. */
  required: number;
  /** Tage, über die tatsächlich geschaut wurde (14 oder 28). */
  windowDays: number;
  ready: boolean;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function valuesWithin(points: readonly DatedValue[], now: Date, days: number): number[] {
  const cutoff = now.getTime() - days * 24 * 3600000;
  return points
    .filter(p => {
      const t = new Date(p.date).getTime();
      return !isNaN(t) && t >= cutoff && t <= now.getTime();
    })
    .map(p => p.value)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
}

/**
 * Baseline über die letzten 14 Tage. Reichen die dort vorhandenen Messwerte nicht für
 * BASELINE_MIN_DAYS, wird das Fenster einmalig auf 28 Tage geweitet — lieber eine etwas
 * ältere Bezugsgrösse als gar keine. Bleibt es auch dann zu dünn, gibt es `median: null`
 * und die Oberfläche zeigt den Aufbaufortschritt.
 */
export function rollingBaseline(
  points: readonly DatedValue[],
  now: Date = new Date(),
): BaselineResult {
  const preferred = valuesWithin(points, now, BASELINE_PREFERRED_DAYS);
  if (preferred.length >= BASELINE_MIN_DAYS) {
    return {
      median: median(preferred),
      count: preferred.length,
      required: BASELINE_MIN_DAYS,
      windowDays: BASELINE_PREFERRED_DAYS,
      ready: true,
    };
  }

  const extended = valuesWithin(points, now, BASELINE_MAX_DAYS);
  if (extended.length >= BASELINE_MIN_DAYS) {
    return {
      median: median(extended),
      count: extended.length,
      required: BASELINE_MIN_DAYS,
      windowDays: BASELINE_MAX_DAYS,
      ready: true,
    };
  }

  return {
    median: null,
    count: extended.length,
    required: BASELINE_MIN_DAYS,
    windowDays: BASELINE_MAX_DAYS,
    ready: false,
  };
}

export interface BaselineComparison {
  /** Abweichung in Prozent, positiv = über der Baseline. null wenn nicht berechenbar. */
  deltaPct: number | null;
  /** Absolute Abweichung in der Einheit des Messwerts. null wenn nicht berechenbar. */
  deltaAbs: number | null;
  baseline: BaselineResult;
}

export function compareToBaseline(current: number | null | undefined, baseline: BaselineResult): BaselineComparison {
  if (current == null || !Number.isFinite(current) || baseline.median === null || baseline.median === 0) {
    return { deltaPct: null, deltaAbs: null, baseline };
  }
  return {
    deltaPct: Math.round(((current - baseline.median) / Math.abs(baseline.median)) * 100),
    deltaAbs: Math.round((current - baseline.median) * 10) / 10,
    baseline,
  };
}

/**
 * Satz für die Oberfläche, z.B. "HRV 12 % unter deinem Schnitt".
 * `null`, wenn es nichts zu vergleichen gibt — dann zeigt die UI den BaselineHint.
 * Abweichungen unter 3 % werden als "wie dein Schnitt" formuliert: alles darunter ist
 * bei Tageswerten Messrauschen und keine Aussage.
 */
export function describeComparison(label: string, comparison: BaselineComparison): string | null {
  if (comparison.deltaPct === null) return null;
  const pct = comparison.deltaPct;
  if (Math.abs(pct) < 3) return `${label} wie dein Schnitt`;
  const direction = pct > 0 ? 'über' : 'unter';
  return `${label} ${Math.abs(pct)} % ${direction} deinem Schnitt`;
}

/** Fortschrittstext, solange die Baseline aufgebaut wird. */
export function describeBaselineProgress(baseline: BaselineResult): string {
  return `Baseline wird aufgebaut (${baseline.count} von ${baseline.required} Tagen)`;
}
