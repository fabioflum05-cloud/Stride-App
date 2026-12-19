// utils/scoreBreakdown.ts
// Die Einzelkomponenten hinter Erholungs- und Sleep-Score — Grundlage für
// "Warum dieser Wert?" auf der Startseite.
//
// Wichtig: Dieses Modul hält jetzt die eigentliche Rechnung, und calcRecovery() /
// calculateSleepScore() in applehealth.ts delegieren hierher. Dadurch gibt es die Formel
// weiterhin nur EINMAL — hätte man die Aufschlüsselung danebengestellt, würden Score und
// Erklärung mit der Zeit auseinanderlaufen. Signaturen und Ergebnisse der beiden
// bestehenden Funktionen bleiben unverändert.
//
// Bewusst ohne React-Native-Importe, damit das Modul unter ts-jest läuft.

export interface ScoreComponent {
  key: string;
  label: string;
  /** Der Messwert, wie er angezeigt wird (z.B. "58 ms"). */
  display: string;
  /** Normierter Teilwert 0–100. */
  value: number;
  /** Nominalgewicht der Komponente in der Formel. */
  weight: number;
  /** Tatsächlicher Beitrag zum Score. Die Summe aller Beiträge ergibt exakt den Score. */
  contribution: number;
}

export interface MissingComponent {
  key: string;
  label: string;
  /** Warum der Wert fehlt — wird dem Nutzer so gezeigt. */
  reason: string;
}

export interface ScoreBreakdown {
  score: number;
  components: ScoreComponent[];
  missing: MissingComponent[];
  /**
   * Summe der Nominalgewichte der vorhandenen Komponenten (1 = vollständig).
   * Bei weniger als 1 wurde renormalisiert, der Score beruht also auf weniger Daten.
   */
  coverage: number;
}

interface RawPart {
  key: string;
  label: string;
  display: string;
  value: number;
  weight: number;
}

/**
 * Verteilt die Rundungsdifferenz nach dem Verfahren der grössten Reste, damit die
 * angezeigten Beiträge exakt den (gerundeten) Score ergeben. Ohne das würden drei
 * einzeln gerundete Beiträge je nach Werten 1 Punkt neben dem Score landen — und ein
 * "32 + 23 + 19 = 74", das nicht aufgeht, ist genau die Art Detail, die Vertrauen kostet.
 */
function distributeRounding(raw: number[], total: number): number[] {
  const floors = raw.map(Math.floor);
  const assigned = floors.reduce((a, b) => a + b, 0);
  let remaining = total - assigned;

  const order = raw
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);

  const result = [...floors];
  for (const { i } of order) {
    if (remaining <= 0) break;
    result[i] += 1;
    remaining -= 1;
  }
  return result;
}

function buildBreakdown(parts: RawPart[], missing: MissingComponent[]): ScoreBreakdown {
  const coverage = parts.reduce((sum, p) => sum + p.weight, 0);
  if (coverage <= 0) {
    return { score: 0, components: [], missing, coverage: 0 };
  }

  // Renormalisierung auf die tatsächlich vorhandenen Komponenten — dasselbe Verfahren,
  // das calcRecovery()/calculateSleepScore() schon immer verwenden: kein erfundener
  // Neutralwert für fehlende Daten, stattdessen wird deren Gewicht umgelegt.
  const raw = parts.map(p => (p.value * p.weight) / coverage);
  const score = Math.round(raw.reduce((a, b) => a + b, 0));
  const contributions = distributeRounding(raw, score);

  return {
    score,
    components: parts.map((p, i) => ({ ...p, contribution: contributions[i] })),
    missing,
    coverage,
  };
}

// ─── Erholungs-Score ──────────────────────────────────────────────────────────

export interface RecoveryInput {
  hrv: number | null;
  restingHR: number | null;
  sleepHours: number;
  sleepQuality: number;
}

const DEFAULT_HRV_BASELINE = 55;

/**
 * Erholung 0–100 mit Einzelkomponenten: HRV 40 %, Ruhepuls 25 %, Schlaf 35 %.
 * Die Schlafkomponente ist immer dabei (so war es in calcRecovery() schon immer) —
 * fehlen Schlafstunden, sagt `display` das offen, statt eine 0 als Messwert auszugeben.
 */
export function recoveryBreakdown(d: RecoveryInput, avgHRV: number | null): ScoreBreakdown {
  const parts: RawPart[] = [];
  const missing: MissingComponent[] = [];

  if (d.hrv !== null) {
    const base = avgHRV ?? DEFAULT_HRV_BASELINE;
    parts.push({
      key: 'hrv',
      label: 'HRV',
      display: `${d.hrv} ms`,
      value: Math.min(100, Math.max(0, (d.hrv / base) * 80)),
      weight: 0.40,
    });
  } else {
    missing.push({ key: 'hrv', label: 'HRV', reason: 'noch kein HRV heute' });
  }

  if (d.restingHR !== null) {
    parts.push({
      key: 'restingHR',
      label: 'Ruhepuls',
      display: `${d.restingHR} bpm`,
      value: Math.min(100, Math.max(0, ((80 - d.restingHR) / 30) * 100)),
      weight: 0.25,
    });
  } else {
    missing.push({ key: 'restingHR', label: 'Ruhepuls', reason: 'kein Ruhepuls aus Apple Health' });
  }

  const hoursPart = Math.min(100, (d.sleepHours / 8) * 100);
  const qualityPart = ((d.sleepQuality - 1) / 4) * 100;
  parts.push({
    key: 'sleep',
    label: 'Schlaf',
    display: d.sleepHours > 0 ? `${d.sleepHours.toFixed(1)} h` : 'keine Schlafdaten',
    value: hoursPart * 0.6 + qualityPart * 0.4,
    weight: 0.35,
  });

  return buildBreakdown(parts, missing);
}

// ─── Sleep Score ──────────────────────────────────────────────────────────────

// Absolute Zielwerte für einen gesunden Erwachsenen (statt Anteil an der eigenen
// Gesamtschlafzeit — sonst bekäme eine kurze Nacht mit hohem Prozent-Anteil denselben
// Score wie eine lange Nacht mit mehr absoluten Minuten).
export const DEEP_TARGET_MIN = 90;
export const REM_TARGET_MIN = 105;

// Dauer-Komponente: eigenständige Kurve statt eines flachen Plateaus, damit eine 5h-Nacht
// spürbar schlechter bewertet wird als eine 8h-Nacht. Optimalbereich 7–9h nach der
// NSF-Empfehlung für Erwachsene; unter 4h bzw. ab 10h gibt es 0 Punkte.
export const DUR_FLOOR_MIN = 240;
export const DUR_OPTIMAL_LOW_MIN = 420;
export const DUR_OPTIMAL_HIGH_MIN = 540;
export const DUR_CEIL_MIN = 600;

export function durationScore(schlafMin: number): number {
  if (schlafMin < DUR_FLOOR_MIN) return 0;
  if (schlafMin < DUR_OPTIMAL_LOW_MIN) {
    return ((schlafMin - DUR_FLOOR_MIN) / (DUR_OPTIMAL_LOW_MIN - DUR_FLOOR_MIN)) * 100;
  }
  if (schlafMin <= DUR_OPTIMAL_HIGH_MIN) return 100;
  if (schlafMin < DUR_CEIL_MIN) {
    return (1 - (schlafMin - DUR_OPTIMAL_HIGH_MIN) / (DUR_CEIL_MIN - DUR_OPTIMAL_HIGH_MIN)) * 100;
  }
  return 0;
}

export interface SleepScoreInput {
  schlafMin: number;
  tiefZeit: number;
  remZeit: number;
  hrv: number | null;
  tiefsterPuls: number | null;
  avgPuls: number;
}

function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (h <= 0) return `${m} min`;
  return m > 0 ? `${h} h ${m} min` : `${h} h`;
}

/**
 * Sleep Score 0–100 mit Einzelkomponenten:
 * Tiefschlaf 30 %, Dauer 25 %, REM 20 %, HRV 15 %, tiefster Puls 10 %.
 * HRV und tiefster Puls sind nullable — fehlt einer, fliesst kein erfundener Wert ein,
 * sondern das Gewicht wird auf die übrigen Komponenten umgelegt.
 */
export function sleepScoreBreakdown(data: SleepScoreInput): ScoreBreakdown {
  const parts: RawPart[] = [
    {
      key: 'deep',
      label: 'Tiefschlaf',
      display: formatMinutes(data.tiefZeit),
      value: Math.min(data.tiefZeit / DEEP_TARGET_MIN, 1) * 100,
      weight: 0.30,
    },
    {
      key: 'duration',
      label: 'Dauer',
      display: formatMinutes(data.schlafMin),
      value: durationScore(data.schlafMin),
      weight: 0.25,
    },
    {
      key: 'rem',
      label: 'REM',
      display: formatMinutes(data.remZeit),
      value: Math.min(data.remZeit / REM_TARGET_MIN, 1) * 100,
      weight: 0.20,
    },
  ];
  const missing: MissingComponent[] = [];

  if (data.hrv !== null) {
    parts.push({
      key: 'hrv',
      label: 'HRV',
      display: `${data.hrv} ms`,
      value: Math.min(data.hrv / 75, 1) * 100,
      weight: 0.15,
    });
  } else {
    missing.push({ key: 'hrv', label: 'HRV', reason: 'noch kein HRV heute' });
  }

  if (data.tiefsterPuls !== null) {
    parts.push({
      key: 'lowestHR',
      label: 'Tiefster Puls',
      display: `${data.tiefsterPuls} bpm`,
      value: Math.max(0, Math.min((65 - data.tiefsterPuls) / 25, 1)) * 100,
      weight: 0.10,
    });
  } else {
    missing.push({ key: 'lowestHR', label: 'Tiefster Puls', reason: 'kein Puls aus Apple Health' });
  }

  return buildBreakdown(parts, missing);
}
