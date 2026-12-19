// utils/trainingLoad.ts
// Trainingslast nach Foster: Tagesbelastung, Monotonie/Strain und die Einordnung der
// aktuellen Woche gegenüber der eigenen Baseline.
//
// Die Tagesbelastungs-Rechnung lag bisher innerhalb von calcTrainingMonotony()
// (utils/applehealth.ts) und ist hierher gezogen, damit der Belastungs-Ring auf der
// Startseite dieselbe Logik nutzt statt einer zweiten Variante — und damit sie unter
// ts-jest testbar ist. calcTrainingMonotony() delegiert hierher, Signatur und Ergebnis
// bleiben unverändert.

export interface LoadWorkout {
  date: string;
  /** Dauer in Minuten. */
  duration: number;
  /** 0-100-Komposit aus Gym/Judo-Auswertung, falls vorhanden. */
  score?: number;
  avgHeartRate?: number | null;
}

export interface LoadContext {
  /** Ruhepuls für den Tag des Workouts, oder null wenn unbekannt. */
  restingHRFor: (isoDate: string) => number | null;
  /** Maximalpuls (220 − Alter), oder null wenn kein Alter hinterlegt ist. */
  maxHR: number | null;
}

export interface DailyLoadResult {
  /** Eine Zeile pro Tag im Fenster, chronologisch. Ruhetage stehen als 0 drin. */
  loads: { date: string; load: number }[];
  totalWorkouts: number;
  countedWorkouts: number;
  /** avgHeartRate oder Ruhepuls fehlt — Apple-Health-Datenlücke. */
  missingHRWorkouts: number;
  /** Puls da, aber kein Alter im Profil — nutzerseitig behebbar. */
  missingAgeWorkouts: number;
}

function dayOf(isoDate: string): string {
  return isoDate.slice(0, 10);
}

/**
 * Tagesbelastung = Summe aus Dauer(min) × Intensitätsfaktor(0-1) je Workout des Tages.
 * Ruhetage zählen bewusst als 0 statt zu fehlen — ohne sie wäre "jeden Tag gleich hart
 * trainiert" nicht von "hart trainiert plus genug Ruhetage" zu unterscheiden.
 *
 * Intensitätsfaktor:
 *  - Gym/Judo: der vorhandene `score`/100.
 *  - Cardio/Lauf ohne Score: %HRR nach Karvonen = (avgHR − RuheHR) / (maxHR − RuheHR).
 *    Fehlt avgHR oder RuheHR → Workout fliesst nicht ein (missingHRWorkouts).
 *    Fehlt das Alter → ebenfalls nicht (missingAgeWorkouts), separat gezählt, damit die
 *    Oberfläche "trag dein Alter nach" von "Apple Health hat keine Daten" unterscheiden kann.
 */
export function computeDailyLoads(
  workouts: readonly LoadWorkout[],
  days: number,
  ctx: LoadContext,
  now: Date = new Date(),
): DailyLoadResult {
  const nowMs = now.getTime();
  const cutoff = nowMs - days * 24 * 3600000;
  const inWindow = workouts.filter(w => {
    const t = new Date(w.date).getTime();
    return !isNaN(t) && t >= cutoff;
  });

  let missingHRWorkouts = 0;
  let missingAgeWorkouts = 0;

  const loadByDay = new Map<string, number>();
  for (let i = 0; i < days; i++) {
    loadByDay.set(new Date(nowMs - i * 24 * 3600000).toISOString().slice(0, 10), 0);
  }

  for (const w of inWindow) {
    let factor: number | null = null;

    if (w.score !== undefined && w.score !== null) {
      factor = Math.max(0, Math.min(1, w.score / 100));
    } else if (w.avgHeartRate !== undefined && w.avgHeartRate !== null) {
      const rhr = ctx.restingHRFor(w.date);
      if (rhr === null) {
        missingHRWorkouts++;
      } else if (ctx.maxHR === null || ctx.maxHR <= rhr) {
        missingAgeWorkouts++;
      } else {
        factor = Math.max(0, Math.min(1, (w.avgHeartRate - rhr) / (ctx.maxHR - rhr)));
      }
    } else {
      missingHRWorkouts++;
    }

    if (factor !== null) {
      const day = dayOf(w.date);
      if (loadByDay.has(day)) {
        loadByDay.set(day, (loadByDay.get(day) ?? 0) + w.duration * factor);
      }
    }
  }

  const loads = Array.from(loadByDay.entries())
    .map(([date, load]) => ({ date, load }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    loads,
    totalWorkouts: inWindow.length,
    countedWorkouts: inWindow.length - missingHRWorkouts - missingAgeWorkouts,
    missingHRWorkouts,
    missingAgeWorkouts,
  };
}

/**
 * Monotonie = Mittelwert(Tagesbelastung) / Stichproben-SD(Tagesbelastung);
 * Strain = Mittelwert × Monotonie. `null` bei gleichförmiger Belastung (SD = 0) —
 * der Quotient wäre dann unendlich, und Scheinpräzision ist schlimmer als kein Wert.
 */
export function monotonyFromLoads(loads: readonly number[]): { monotony: number | null; strain: number | null } {
  if (loads.length === 0) return { monotony: null, strain: null };
  const mean = loads.reduce((a, b) => a + b, 0) / loads.length;
  const variance = loads.length > 1
    ? loads.reduce((s, v) => s + (v - mean) ** 2, 0) / (loads.length - 1)
    : 0;
  const stdDev = Math.sqrt(variance);
  const monotony = stdDev > 0 ? Math.round((mean / stdDev) * 100) / 100 : null;
  const strain = monotony !== null ? Math.round(mean * monotony) : null;
  return { monotony, strain };
}

/**
 * Gängige Foster-Schwelle: ab einer Monotonie von 2,0 gilt die Belastung als zu gleichförmig.
 * Für Strain gibt es bewusst KEINE absolute Schwelle — Strain skaliert mit dem individuellen
 * Trainingsumfang, ein fixer Wert wäre für Einsteiger und Leistungssportler gleichzeitig falsch.
 * Stattdessen wird Strain über loadVsBaseline() gegen die eigene Historie eingeordnet.
 */
export const MONOTONY_HIGH = 2.0;

/** Ab so vielen Tagen eigener Trainingshistorie ist ein Belastungsvergleich sinnvoll. */
export const LOAD_BASELINE_MIN_DAYS = 14;

export interface LoadVsBaseline {
  /** Aktuelle 7-Tage-Last in Prozent der eigenen üblichen 7-Tage-Last. null wenn unbekannt. */
  percent: number | null;
  /** Summe der Tagesbelastung der letzten 7 Tage. */
  acute7: number;
  /** Übliche 7-Tage-Last (Mittel über das ganze Fenster, auf 7 Tage hochgerechnet). */
  usual7: number | null;
  /** Tage eigener Trainingshistorie im Fenster. */
  daysOfHistory: number;
  ready: boolean;
}

/**
 * Setzt die aktuelle Woche ins Verhältnis zur eigenen Gewohnheit: 100 % heisst "so viel wie
 * üblich", 140 % heisst "deutlich mehr als üblich". Bewusst kein Vergleich gegen einen
 * fixen Zielwert — "viel" ist bei jedem anders.
 *
 * `usual7` ist der Durchschnitt über das gesamte Fenster, auf sieben Tage hochgerechnet.
 * Dadurch zählt die aktuelle Woche in beiden Grössen mit; ein einzelner harter Block
 * verschiebt den Bezug also nur gedämpft.
 */
export function loadVsBaseline(
  dailyLoads: readonly { date: string; load: number }[],
  now: Date = new Date(),
): LoadVsBaseline {
  if (dailyLoads.length === 0) {
    return { percent: null, acute7: 0, usual7: null, daysOfHistory: 0, ready: false };
  }

  const sorted = [...dailyLoads].sort((a, b) => a.date.localeCompare(b.date));
  const acuteCutoff = now.getTime() - 7 * 24 * 3600000;
  const acute7 = sorted
    .filter(d => new Date(`${d.date}T12:00:00`).getTime() >= acuteCutoff)
    .reduce((sum, d) => sum + d.load, 0);

  const firstTrainingIndex = sorted.findIndex(d => d.load > 0);
  const daysOfHistory = firstTrainingIndex === -1 ? 0 : sorted.length - firstTrainingIndex;

  const totalLoad = sorted.reduce((sum, d) => sum + d.load, 0);
  const usual7 = sorted.length > 0 ? (totalLoad / sorted.length) * 7 : null;

  const ready = daysOfHistory >= LOAD_BASELINE_MIN_DAYS && usual7 !== null && usual7 > 0;

  return {
    percent: ready && usual7 ? Math.round((acute7 / usual7) * 100) : null,
    acute7: Math.round(acute7),
    usual7: usual7 !== null ? Math.round(usual7) : null,
    daysOfHistory,
    ready,
  };
}
