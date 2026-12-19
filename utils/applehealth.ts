// utils/applehealth.ts
// Apple Health (HealthKit) Integration via @kingstinct/react-native-healthkit (Nitro Modules, New Architecture compatible).
// iOS only — requires a custom dev client / EAS build (not available in Expo Go).

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import {
  CategoryValueSleepAnalysis,
  enableBackgroundDelivery,
  getMostRecentQuantitySample,
  isHealthDataAvailable,
  type ObjectTypeIdentifier,
  queryCategorySamples,
  queryQuantitySamples,
  queryStatisticsForQuantity,
  queryWorkoutSamples,
  requestAuthorization,
  subscribeToChanges,
  UpdateFrequency,
  WorkoutActivityType,
} from '@kingstinct/react-native-healthkit';
import {
  clusterSleepSessions,
  getFallAsleepTime,
  getWakeTime,
  type QuantitySampleLike,
  resolveMainSleepSession,
  resolvePreferredQuantitySample,
} from './healthkitResolvers';

const HEALTH_KEY = 'stride_health_history';
const SLEEP_KEY = 'lastSleep';
const LAST_SYNC_KEY = 'appleHealthLastSync';
const WORKOUTS_KEY = 'workouts';
const BATTERY_KEY = 'batteryData';
const MUSCLE_KEY = 'muscleRecovery';

type Lang = 'de' | 'en';

interface DayHealth {
  date: string;
  hrv: number | null;
  restingHR: number | null;
  sleepHours: number;
  sleepQuality: number;
  recoveryScore: number;
  stressScore?: number | null;
  steps?: number | null;
  activeEnergy?: number | null;
  basalEnergy?: number | null;
  bodyweight: number | null;
  notes: string;
}

interface StoredWorkout {
  id: string;
  date: string;
  name: string;
  exercises: unknown[];
  duration: number;
  intensity: number;
  type: 'gym' | 'run' | 'manual' | 'judo' | 'cardio';
  source?: 'manual' | 'apple_health';
  activityType?: number;
  calories?: number;
  distance?: number;
  score?: number;
  avgHeartRate?: number | null;
}

function isHealthKitAvailable(): boolean {
  return Platform.OS === 'ios' && isHealthDataAvailable();
}

/** Read-Typen, die die App anfragt. HRV ist seit dem Morgen-Check wieder dabei, aber NUR als
 * Vorbefüllung: fetchTodayHRV() liest einen heutigen Wert, falls Apple Health einen hat; die
 * verbindliche Eingabe bleibt der Morgen-Check (saveManualHRV()). Ohne Apple-Health-Wert wird
 * nichts erfunden. VO2max bleibt reine manuelle Eingabe (app/athlete-profile.tsx). */
const HEALTHKIT_READ_TYPES: readonly ObjectTypeIdentifier[] = [
  'HKQuantityTypeIdentifierHeartRateVariabilitySDNN',
  'HKQuantityTypeIdentifierRestingHeartRate',
  'HKQuantityTypeIdentifierHeartRate',
  'HKQuantityTypeIdentifierStepCount',
  'HKQuantityTypeIdentifierActiveEnergyBurned',
  'HKQuantityTypeIdentifierBasalEnergyBurned',
  'HKCategoryTypeIdentifierSleepAnalysis',
  'HKWorkoutTypeIdentifier',
];

export async function initHealthKit(): Promise<boolean> {
  if (!isHealthKitAvailable()) return false;
  return requestAuthorization({ toRead: HEALTHKIT_READ_TYPES });
}

async function fetchLatestRestingHeartRate(): Promise<number | null> {
  const sample = await getMostRecentQuantitySample('HKQuantityTypeIdentifierRestingHeartRate', 'count/min');
  return sample ? Math.round(sample.quantity) : null;
}

/**
 * HRV (SDNN, ms) von HEUTE aus Apple Health — nur zur Vorbefüllung des Morgen-Checks.
 * Quellenauflösung über resolvePreferredQuantitySample() (Garmin bevorzugt); aus dem Pool
 * wird das Sample mit der längsten Messdauer gewählt, weil eine nächtliche HRV-Summary
 * aussagekräftiger ist als ein kurzer Spotcheck tagsüber.
 * `null`, wenn Apple Health für heute nichts hat — dann fragt der Morgen-Check nach einer
 * Eingabe und akzeptiert auch "Überspringen". Es wird nie ein Wert geschätzt oder kopiert.
 */
export async function fetchTodayHRV(): Promise<number | null> {
  if (!isHealthKitAvailable()) return null;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  try {
    const samples = await queryQuantitySamples('HKQuantityTypeIdentifierHeartRateVariabilitySDNN', {
      filter: { date: { startDate: start, endDate: new Date() } },
      unit: 'ms',
      limit: 0,
      ascending: false,
    });
    const duration = (s: QuantitySampleLike) => s.endDate.getTime() - s.startDate.getTime();
    const picked = resolvePreferredQuantitySample(
      samples as unknown as readonly QuantitySampleLike[],
      pool => pool.reduce((best, s) => (duration(s) > duration(best) ? s : best)),
    );
    if (!picked) return null;
    const value = Math.round(picked.quantity);
    return value > 0 && value <= 300 ? value : null;
  } catch {
    return null;
  }
}

interface SleepDetails {
  hours: number;
  startDate: string;
  endDate: string;
  deepMin: number;
  remMin: number;
  lightMin: number;
  awakeMin: number;
  avgHeartRate: number | null;
}

/**
 * Liefert Schlafphasen (Tief/REM/Leicht/Wach in Minuten) sowie den Durchschnittspuls der
 * Hauptschlaf-Session der letzten Nacht (12:00 Vortag bis jetzt) aus HealthKit.
 * Gruppiert alle Sleep-Samples in Sessions (clusterSleepSessions) und wählt darunter gezielt
 * die Session mit der größten Nachtfenster-Überlappung (resolveMainSleepSession) — ein
 * zusätzlicher Mittagsschlaf im selben Zeitraum wird dadurch automatisch ausgeschlossen,
 * statt fälschlich als früheste Einschlafzeit gewertet zu werden.
 */
async function fetchLastNightSleepDetails(): Promise<SleepDetails | null> {
  const start = new Date();
  start.setDate(start.getDate() - 1);
  start.setHours(12, 0, 0, 0);

  const samples = await queryCategorySamples('HKCategoryTypeIdentifierSleepAnalysis', {
    filter: { date: { startDate: start, endDate: new Date() } },
    limit: 0,
    ascending: false,
  });

  const sessions = clusterSleepSessions(samples);
  const main = resolveMainSleepSession(sessions);
  if (!main) return null;

  const fallAsleep = getFallAsleepTime(main);
  const wake = getWakeTime(main);
  if (!fallAsleep || !wake) return null;

  let totalMs = 0, deepMs = 0, remMs = 0, lightMs = 0, awakeMs = 0;
  main.samples.forEach(s => {
    const value = s.value as CategoryValueSleepAnalysis;
    const ms = s.endDate.getTime() - s.startDate.getTime();
    switch (value) {
      case CategoryValueSleepAnalysis.asleepDeep:
        deepMs += ms; totalMs += ms; break;
      case CategoryValueSleepAnalysis.asleepREM:
        remMs += ms; totalMs += ms; break;
      case CategoryValueSleepAnalysis.asleepCore:
      case CategoryValueSleepAnalysis.asleepUnspecified:
        lightMs += ms; totalMs += ms; break;
      case CategoryValueSleepAnalysis.awake:
        awakeMs += ms; break;
      default:
        break;
    }
  });

  if (totalMs === 0) return null;

  // Validierung als zusätzliches Sicherheitsnetz — mit korrektem Session-Clustering sollte
  // dies kaum noch greifen, schützt aber weiterhin vor unplausiblen Randfällen.
  const durationHours = (wake.getTime() - fallAsleep.getTime()) / 3600000;
  if (durationHours < 2 || durationHours > 16) return null;
  const bedHour = fallAsleep.getHours();
  const bedtimeIsPlausible = bedHour >= 18 || bedHour < 6;
  if (!bedtimeIsPlausible) return null;

  let avgHeartRate: number | null = null;
  try {
    const hrRes = await queryStatisticsForQuantity('HKQuantityTypeIdentifierHeartRate', ['discreteAverage'], {
      filter: { date: { startDate: fallAsleep, endDate: wake } },
      unit: 'count/min',
    });
    avgHeartRate = hrRes.averageQuantity ? Math.round(hrRes.averageQuantity.quantity) : null;
  } catch {
    // ignore — avg HR optional
  }

  return {
    hours: Math.round((totalMs / 3600000) * 10) / 10,
    startDate: fallAsleep.toISOString(),
    endDate: wake.toISOString(),
    deepMin: Math.round(deepMs / 60000),
    remMin: Math.round(remMs / 60000),
    lightMin: Math.round(lightMs / 60000),
    awakeMin: Math.round(awakeMs / 60000),
    avgHeartRate,
  };
}

/** Durchschnittspuls im angegebenen Zeitfenster aus HealthKit — dieselbe Abfrage wie in
 * fetchLastNightSleepDetails(), hier auf ein Workout-Zeitfenster statt eine Schlaf-Session
 * angewendet. `null` wenn Apple Health für dieses Fenster keine Pulsdaten hat. */
async function fetchAvgHeartRateInWindow(startDate: Date, endDate: Date): Promise<number | null> {
  try {
    const hrRes = await queryStatisticsForQuantity('HKQuantityTypeIdentifierHeartRate', ['discreteAverage'], {
      filter: { date: { startDate, endDate } },
      unit: 'count/min',
    });
    return hrRes.averageQuantity ? Math.round(hrRes.averageQuantity.quantity) : null;
  } catch {
    return null;
  }
}

async function fetchTodaySteps(): Promise<number | null> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  try {
    const res = await queryStatisticsForQuantity('HKQuantityTypeIdentifierStepCount', ['cumulativeSum'], {
      filter: { date: { startDate: start, endDate: new Date() } },
      unit: 'count',
    });
    return res.sumQuantity ? Math.round(res.sumQuantity.quantity) : null;
  } catch {
    return null;
  }
}

async function fetchTodayActiveEnergy(): Promise<number | null> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  try {
    const res = await queryStatisticsForQuantity('HKQuantityTypeIdentifierActiveEnergyBurned', ['cumulativeSum'], {
      filter: { date: { startDate: start, endDate: new Date() } },
      unit: 'kcal',
    });
    return res.sumQuantity ? Math.round(res.sumQuantity.quantity) : null;
  } catch {
    return null;
  }
}

async function fetchTodayBasalEnergy(): Promise<number | null> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  try {
    const res = await queryStatisticsForQuantity('HKQuantityTypeIdentifierBasalEnergyBurned', ['cumulativeSum'], {
      filter: { date: { startDate: start, endDate: new Date() } },
      unit: 'kcal',
    });
    return res.sumQuantity ? Math.round(res.sumQuantity.quantity) : null;
  } catch {
    return null;
  }
}

export function calcRecovery(d: DayHealth, avgHRV: number | null): number {
  let score = 0; let w = 0;
  if (d.hrv !== null) {
    const base = avgHRV ?? 55;
    score += Math.min(100, Math.max(0, (d.hrv / base) * 80)) * 0.40; w += 0.40;
  }
  if (d.restingHR !== null) {
    score += Math.min(100, Math.max(0, ((80 - d.restingHR) / 30) * 100)) * 0.25; w += 0.25;
  }
  const hp = Math.min(100, (d.sleepHours / 8) * 100);
  const qp = ((d.sleepQuality - 1) / 4) * 100;
  score += (hp * 0.6 + qp * 0.4) * 0.35; w += 0.35;
  return w > 0 ? Math.round(score / w) : 0;
}

function computeBaselines(history: DayHealth[], excludeDate: string): { hrvBaseline: number | null; rhrBaseline: number | null } {
  const past = history
    .filter(h => h.date !== excludeDate)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 7);
  const hrvVals = past.map(h => h.hrv).filter((v): v is number => v !== null && v !== undefined);
  const rhrVals = past.map(h => h.restingHR).filter((v): v is number => v !== null && v !== undefined);
  return {
    hrvBaseline: hrvVals.length ? hrvVals.reduce((a, b) => a + b, 0) / hrvVals.length : null,
    rhrBaseline: rhrVals.length ? rhrVals.reduce((a, b) => a + b, 0) / rhrVals.length : null,
  };
}

/**
 * HRV Coefficient of Variation (%) über die letzten `days` Tage — Tag-zu-Tag-Schwankungsbreite
 * des HRV relativ zum eigenen Mittelwert (Stichproben-Standardabweichung / Mittelwert × 100).
 * Ein steigender CV gilt unabhängig vom reinen HRV-Durchschnitt als früher Hinweis auf
 * kumulative Ermüdung/Übertraining. Braucht mindestens 4 Werte im Fenster — bei weniger ist
 * eine Schwankungsbreite statistisch nicht aussagekräftig, daher dann `null` statt Scheinpräzision.
 */
export function calcHRVCoefficientOfVariation(history: DayHealth[], days: number): number | null {
  const cutoff = Date.now() - days * 24 * 3600000;
  const vals = history
    .filter(h => new Date(h.date).getTime() >= cutoff)
    .map(h => h.hrv)
    .filter((v): v is number => v !== null && v !== undefined);

  if (vals.length < 4) return null;

  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  if (mean <= 0) return null;
  const variance = vals.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (vals.length - 1);
  const stdDev = Math.sqrt(variance);
  return Math.round((stdDev / mean) * 100 * 10) / 10;
}

/**
 * Kombiniertes Frühwarnsignal: HRV heute ≥1 Stichproben-SD unter der 7-Tage-Baseline
 * UND Ruhepuls heute ≥1 SD über der 7-Tage-Baseline, am selben Tag. Beide Bedingungen
 * müssen gleichzeitig zutreffen — das unterscheidet das Signal von den bereits einzeln
 * angezeigten HRV-/Ruhepuls-Zonen. Braucht mindestens 4 Werte im Baseline-Fenster je Metrik,
 * sonst kein Signal (statistisch nicht aussagekräftig). Rein statistisches Muster, keine Diagnose.
 */
export function checkEarlyWarningSignal(
  history: DayHealth[],
  today: { hrv: number | null; restingHR: number | null; date: string }
): { active: boolean; hrvDeltaPct: number | null; rhrDeltaBpm: number | null } {
  const past = history
    .filter(h => h.date !== today.date)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 7);
  const hrvVals = past.map(h => h.hrv).filter((v): v is number => v !== null && v !== undefined);
  const rhrVals = past.map(h => h.restingHR).filter((v): v is number => v !== null && v !== undefined);

  const sampleStdDev = (vals: number[], mean: number) =>
    Math.sqrt(vals.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (vals.length - 1));

  const hrvMean = hrvVals.length >= 4 ? hrvVals.reduce((a, b) => a + b, 0) / hrvVals.length : null;
  const rhrMean = rhrVals.length >= 4 ? rhrVals.reduce((a, b) => a + b, 0) / rhrVals.length : null;
  const hrvStd = hrvMean !== null ? sampleStdDev(hrvVals, hrvMean) : null;
  const rhrStd = rhrMean !== null ? sampleStdDev(rhrVals, rhrMean) : null;

  const hrvDeltaPct = today.hrv !== null && hrvMean !== null && hrvMean > 0
    ? Math.round(((today.hrv - hrvMean) / hrvMean) * 100)
    : null;
  const rhrDeltaBpm = today.restingHR !== null && rhrMean !== null
    ? Math.round(today.restingHR - rhrMean)
    : null;

  const hrvLow = today.hrv !== null && hrvMean !== null && hrvStd !== null && hrvStd > 0
    && today.hrv <= hrvMean - hrvStd;
  const rhrHigh = today.restingHR !== null && rhrMean !== null && rhrStd !== null && rhrStd > 0
    && today.restingHR >= rhrMean + rhrStd;

  return { active: !!(hrvLow && rhrHigh), hrvDeltaPct, rhrDeltaBpm };
}

/**
 * Chronisches Schlafdefizit (h) über die letzten `days` Tage: Summe aus (Zielschlaf − Ist-Schlaf)
 * pro Tag, wobei einzelne Überschuss-Nächte das laufende Defizit verringern, es aber nicht unter 0
 * "ansparen" können (kein Schlaf-Guthaben). Zielschlaf = 7h, derselbe Wert, ab dem
 * `durationScore()` den 100%-Bereich beginnt, damit "Ziel" app-weit konsistent bleibt.
 * Nimmt bewusst ein generisches {date, hours}-Array statt `DayHealth[]`, da `sleepHours` in
 * `stride_health_history` nur bei Apple-Health-Sync gefüllt wird — manuell geloggter Schlaf
 * (sleep.tsx) landet in `sleepHistory` und muss davon unabhängig auswertbar sein.
 * `null` wenn im Fenster kein einziger Tag Daten hat.
 */
export function calcSleepDebt(entries: { date: string; hours: number }[], days: number): number | null {
  const targetHours = DUR_OPTIMAL_LOW_MIN / 60;
  const cutoff = Date.now() - days * 24 * 3600000;
  const dayEntries = entries
    .filter(h => new Date(h.date).getTime() >= cutoff && h.hours > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (dayEntries.length === 0) return null;

  let debt = 0;
  for (const h of dayEntries) {
    debt = Math.max(0, debt + (targetHours - h.hours));
  }
  return Math.round(debt * 10) / 10;
}

export interface MonotonyWorkoutInput {
  date: string;
  duration: number;
  score?: number;
  avgHeartRate?: number | null;
}

export interface TrainingMonotonyResult {
  monotony: number | null;
  strain: number | null;
  totalWorkouts: number;
  countedWorkouts: number;
  missingHRWorkouts: number;   // avgHeartRate oder RuheHR nicht verfügbar (Apple-Health-Datenlücke)
  missingAgeWorkouts: number;  // avgHeartRate+RuheHR da, aber Profil-Alter fehlt (nutzerseitig behebbar)
}

/**
 * Trainingsmonotonie & -Strain (Foster-Modell) über die letzten `days` Tage.
 * Tagesbelastung = Summe aus duration(min) × Intensitätsfaktor(0-1) pro Workout des Tages;
 * Ruhetage zählen bewusst als 0 (nicht ausgeschlossen) — sie sind für die Streuung
 * entscheidend, ohne sie wäre "jeden Tag gleich hart trainiert" nicht von "hart + genug
 * Ruhetage" unterscheidbar.
 *
 * Intensitätsfaktor-Quelle pro Workout:
 *  - Gym/Judo: der bereits vorhandene `score`/100 (0-100-Komposit aus Intensität-vs-1RM bzw.
 *    Kampf-Leistung, Volumen, Dauer, Sätzen).
 *  - Apple-Health-Cardio/Run ohne `score`: %HRR nach Karvonen =
 *    (avgHeartRate − RuheHR) / (maxHR − RuheHR), mit maxHR = 220 − Alter (Fox-Formel).
 *    Fehlt avgHeartRate ODER RuheHR (beides Apple-Health-Datenlücken) → Workout wird aus dem
 *    Load-Score ausgeschlossen und in `missingHRWorkouts` gezählt. Ist Alter nicht im Profil
 *    hinterlegt (einzige hier nutzerseitig leicht nachtragbare Lücke) → ausgeschlossen und
 *    separat in `missingAgeWorkouts` gezählt, damit die UI beide Fälle unterschiedlich
 *    kommunizieren kann.
 *
 * Monotonie = Mittelwert(Tagesbelastung) / Stichproben-SD(Tagesbelastung); Strain = Mittelwert × Monotonie.
 * `null` wenn die Belastung im Fenster komplett gleichförmig ist (SD = 0) — der Quotient wäre
 * dann undefiniert/unendlich, keine Scheinpräzision.
 */
export function calcTrainingMonotony(
  workouts: MonotonyWorkoutInput[],
  history: DayHealth[],
  ageYears: number | null,
  days: number
): TrainingMonotonyResult {
  const cutoff = Date.now() - days * 24 * 3600000;
  const inWindow = workouts.filter(w => new Date(w.date).getTime() >= cutoff);

  const restingHRFor = (dateStr: string): number | null => {
    const day = dateStr.slice(0, 10);
    const sameDay = history.find(h => h.date === day && h.restingHR !== null && h.restingHR !== undefined);
    if (sameDay) return sameDay.restingHR as number;
    const all = history.map(h => h.restingHR).filter((v): v is number => v !== null && v !== undefined);
    return all.length ? all.reduce((a, b) => a + b, 0) / all.length : null;
  };

  const maxHR = ageYears !== null && ageYears > 0 ? 220 - ageYears : null;

  let missingHRWorkouts = 0;
  let missingAgeWorkouts = 0;

  const loadByDay = new Map<string, number>();
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.now() - i * 24 * 3600000).toISOString().slice(0, 10);
    loadByDay.set(d, 0);
  }

  for (const w of inWindow) {
    const day = w.date.slice(0, 10);
    let factor: number | null = null;

    if (w.score !== undefined && w.score !== null) {
      factor = Math.max(0, Math.min(1, w.score / 100));
    } else if (w.avgHeartRate !== undefined && w.avgHeartRate !== null) {
      const rhr = restingHRFor(w.date);
      if (rhr === null) {
        missingHRWorkouts++;
      } else if (maxHR === null || maxHR <= rhr) {
        missingAgeWorkouts++;
      } else {
        factor = Math.max(0, Math.min(1, (w.avgHeartRate - rhr) / (maxHR - rhr)));
      }
    } else {
      missingHRWorkouts++;
    }

    if (factor !== null) {
      loadByDay.set(day, (loadByDay.get(day) ?? 0) + w.duration * factor);
    }
  }

  const loads = Array.from(loadByDay.values());
  const mean = loads.reduce((a, b) => a + b, 0) / loads.length;
  const variance = loads.length > 1
    ? loads.reduce((s, v) => s + (v - mean) ** 2, 0) / (loads.length - 1)
    : 0;
  const stdDev = Math.sqrt(variance);

  const monotony = stdDev > 0 ? Math.round((mean / stdDev) * 100) / 100 : null;
  const strain = monotony !== null ? Math.round(mean * monotony) : null;

  return {
    monotony,
    strain,
    totalWorkouts: inWindow.length,
    countedWorkouts: inWindow.length - missingHRWorkouts - missingAgeWorkouts,
    missingHRWorkouts,
    missingAgeWorkouts,
  };
}

/**
 * Stress Score 0-100 (0 = kein Stress, 100 = sehr hoher Stress).
 * Basiert auf der Abweichung von HRV (60%) und Ruhepuls (40%) vom 7-Tage-Baseline.
 */
export function calcStressScore(
  hrv: number | null | undefined,
  hrvBaseline: number | null,
  rhr: number | null | undefined,
  rhrBaseline: number | null
): number | null {
  let score = 0;
  let weight = 0;

  if (hrv != null && hrvBaseline !== null && hrvBaseline > 0) {
    const hrvStress = Math.min(100, Math.max(0, (1 - hrv / hrvBaseline) * 200));
    score += hrvStress * 0.6; weight += 0.6;
  }

  if (rhr != null && rhrBaseline !== null && rhrBaseline > 0) {
    const rhrStress = Math.min(100, Math.max(0, ((rhr - rhrBaseline) / rhrBaseline) * 200));
    score += rhrStress * 0.4; weight += 0.4;
  }

  if (weight === 0) return null;
  return Math.round(score / weight);
}

/** Berechnet den Stress Score für jeden Eintrag der Verlaufshistorie anhand der jeweils vorherigen 7 Tage als Baseline. */
export function getStressHistory(history: DayHealth[]): { date: string; stress: number | null }[] {
  const sorted = [...history].sort((a, b) => a.date.localeCompare(b.date));
  return sorted.map((d, i) => {
    const prev = sorted.slice(Math.max(0, i - 7), i);
    const hrvVals = prev.map(p => p.hrv).filter((v): v is number => v !== null && v !== undefined);
    const rhrVals = prev.map(p => p.restingHR).filter((v): v is number => v !== null && v !== undefined);
    const hrvBaseline = hrvVals.length ? hrvVals.reduce((a, b) => a + b, 0) / hrvVals.length : null;
    const rhrBaseline = rhrVals.length ? rhrVals.reduce((a, b) => a + b, 0) / rhrVals.length : null;
    return { date: d.date, stress: calcStressScore(d.hrv, hrvBaseline, d.restingHR, rhrBaseline) };
  });
}

function sleepComponentScore(sleepHours: number, sleepQuality: number): number {
  const hp = Math.min(100, (sleepHours / 8) * 100);
  const qp = ((sleepQuality - 1) / 4) * 100;
  return Math.round(hp * 0.6 + qp * 0.4);
}

// Absolute Zielwerte für einen gesunden Erwachsenen (statt Anteil an der eigenen Gesamtschlafzeit
// — sonst kann eine kurze Nacht mit hohem *Prozent*-Anteil Tiefschlaf/REM denselben oder einen
// höheren Score bekommen als eine lange Nacht mit mehr *absoluten* Tiefschlaf-/REM-Minuten).
const DEEP_TARGET_MIN = 90;  // ~90min Tiefschlaf/Nacht ist ein gängiger Zielwert für Erwachsene
const REM_TARGET_MIN = 105;  // ~105min REM/Nacht

// Dauer-Komponente: eigenständige Kurve statt eines flachen 100%-Plateaus von 5h-9h, damit eine
// 5h-Nacht spürbar schlechter bewertet wird als eine 8h-Nacht. Optimalbereich 7-9h orientiert
// sich an der NSF-Empfehlung für Erwachsene; unter 4h bzw. ab 10h gibt es 0 Punkte.
const DUR_FLOOR_MIN = 240;     // 4h → 0%
const DUR_OPTIMAL_LOW_MIN = 420;  // 7h → Beginn 100%-Bereich
const DUR_OPTIMAL_HIGH_MIN = 540; // 9h → Ende 100%-Bereich
const DUR_CEIL_MIN = 600;      // 10h → 0% (Overschlafen)

function durationScore(schlafMin: number): number {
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

/**
 * Sleep Score 0-100: Tiefschlaf 30% · Dauer 25% · REM 20% · HRV 15% · tiefster Puls 10%.
 * Geteilte Formel zwischen manuellem Sleep Log (app/sleep.tsx) und Apple Health Import.
 * Tiefschlaf/REM werden gegen absolute Zielminuten bewertet (DEEP_TARGET_MIN/REM_TARGET_MIN),
 * NICHT als Anteil an der eigenen Gesamtschlafzeit — sonst könnte eine kurze Nacht mit hohem
 * *Prozent*-Anteil denselben Score wie eine lange Nacht mit mehr *absoluten* Minuten bekommen.
 * hrv/tiefsterPuls sind nullable: fehlt einer der beiden (z.B. weil Apple Health aktuell keine
 * HRV-Samples liefert), fällt NICHT stillschweigend ein erfundener Wert (0) in die Rechnung —
 * das würde HRV als schlechtestmöglichen Messwert werten und den Score künstlich drücken.
 * Stattdessen wird die fehlende Gewichtung auf die übrigen Komponenten umgelegt (dieselbe
 * Renormalisierung wie in calcRecovery(): gewichtete Summe geteilt durch die Summe der
 * tatsächlich vorhandenen Gewichte — dadurch bleibt 100 weiterhin erreichbar, statt bei
 * fehlendem HRV z.B. bei 85 gedeckelt zu sein).
 */
export function calculateSleepScore(data: {
  schlafMin: number; tiefZeit: number; remZeit: number;
  hrv: number | null; tiefsterPuls: number | null; avgPuls: number;
}): number {
  const { schlafMin, tiefZeit, remZeit, hrv, tiefsterPuls } = data;
  const deepPct = Math.min(tiefZeit / DEEP_TARGET_MIN, 1) * 100;
  const durPct = durationScore(schlafMin);
  const remPct = Math.min(remZeit / REM_TARGET_MIN, 1) * 100;

  let score = 0, w = 0;
  score += deepPct * 0.30; w += 0.30;
  score += durPct * 0.25; w += 0.25;
  score += remPct * 0.20; w += 0.20;
  if (hrv !== null) {
    score += Math.min(hrv / 75, 1) * 100 * 0.15; w += 0.15;
  }
  if (tiefsterPuls !== null) {
    score += Math.max(0, Math.min((65 - tiefsterPuls) / 25, 1)) * 100 * 0.10; w += 0.10;
  }
  return w > 0 ? Math.round(score / w) : 0;
}

export interface TrainingReadiness {
  score: number;
  label: string;
  color: string;
  recommendation: string;
}

/**
 * Trainingsbereitschaft 0-100, analog zum Garmin Readiness Score.
 * Muskel-Erholung 30%, HRV-Status 25%, Schlaf 20%, (100 - Stress) 15%, Tage seit letztem Training 10%.
 */
export function calcTrainingReadiness(params: {
  muscleRecoveryAvg: number;
  hrv: number | null;
  hrvBaseline: number | null;
  sleepScore: number;
  stressScore: number | null;
  daysSinceLastTraining: number;
}, lang: Lang = 'de'): TrainingReadiness {
  const hrvStatus = params.hrv != null && params.hrvBaseline
    ? Math.min(100, Math.max(0, (params.hrv / params.hrvBaseline) * 100))
    : 60;
  const stress = params.stressScore ?? 40;
  const daysBonus = Math.min(100, params.daysSinceLastTraining * 50 + 50);

  const score = Math.round(
    params.muscleRecoveryAvg * 0.30 +
    hrvStatus * 0.25 +
    params.sleepScore * 0.20 +
    (100 - stress) * 0.15 +
    daysBonus * 0.10
  );

  const clamped = Math.max(0, Math.min(100, score));

  let label: string; let color: string; let recommendation: string;
  if (clamped >= 80) {
    color = '#4ADE80';
    label = lang === 'en' ? 'Excellent' : 'Optimal';
    recommendation = lang === 'en' ? 'Train intensely' : 'Intensiv trainieren';
  } else if (clamped >= 60) {
    color = '#60A5FA';
    label = lang === 'en' ? 'Good' : 'Gut';
    recommendation = lang === 'en' ? 'Train normally' : 'Normal trainieren';
  } else if (clamped >= 40) {
    color = '#FBBF24';
    label = lang === 'en' ? 'Moderate' : 'Moderat';
    recommendation = lang === 'en' ? 'Light training' : 'Leichtes Training';
  } else {
    color = '#F87171';
    label = lang === 'en' ? 'Low' : 'Niedrig';
    recommendation = lang === 'en' ? 'Rest day' : 'Ruhetag';
  }

  return { score: clamped, label, color, recommendation };
}

/** Lädt alle benötigten Daten aus AsyncStorage und berechnet die Trainingsbereitschaft. */
export async function getTrainingReadiness(lang: Lang = 'de'): Promise<TrainingReadiness> {
  const [rawHealth, rawSleep, rawMuscles, rawWorkouts] = await Promise.all([
    AsyncStorage.getItem(HEALTH_KEY),
    AsyncStorage.getItem(SLEEP_KEY),
    AsyncStorage.getItem(MUSCLE_KEY),
    AsyncStorage.getItem(WORKOUTS_KEY),
  ]);

  const hist: DayHealth[] = rawHealth ? JSON.parse(rawHealth) : [];
  const todayKey = new Date().toISOString().slice(0, 10);
  const todayEntry = hist.find(h => h.date === todayKey);
  const { hrvBaseline, rhrBaseline } = computeBaselines(hist, todayKey);
  const stressScore = calcStressScore(todayEntry?.hrv ?? null, hrvBaseline, todayEntry?.restingHR ?? null, rhrBaseline);

  let sleepScore = 0;
  if (rawSleep) {
    const s = JSON.parse(rawSleep);
    if (isToday(s.date)) {
      if (typeof s.sleepScore === 'number' && s.sleepScore > 0) {
        sleepScore = s.sleepScore;
      } else if (typeof s.schlafStunden === 'number') {
        sleepScore = sleepComponentScore(s.schlafStunden, todayEntry?.sleepQuality ?? 3);
      }
    } else if (todayEntry) {
      sleepScore = sleepComponentScore(todayEntry.sleepHours, todayEntry.sleepQuality);
    }
  } else if (todayEntry) {
    sleepScore = sleepComponentScore(todayEntry.sleepHours, todayEntry.sleepQuality);
  }

  const muscles: Record<string, { level: number; lastTrained: string | null }> = rawMuscles ? JSON.parse(rawMuscles) : {};
  const levels = Object.values(muscles).map(m => m.level ?? 100);
  const muscleRecoveryAvg = levels.length ? levels.reduce((a, b) => a + b, 0) / levels.length : 100;

  const workouts: { date: string }[] = rawWorkouts ? JSON.parse(rawWorkouts) : [];
  let daysSinceLastTraining = 7;
  if (workouts.length) {
    const lastTs = workouts.reduce((max, w) => Math.max(max, new Date(w.date).getTime()), 0);
    daysSinceLastTraining = Math.max(0, Math.floor((Date.now() - lastTs) / (1000 * 60 * 60 * 24)));
  }

  return calcTrainingReadiness({
    muscleRecoveryAvg,
    hrv: todayEntry?.hrv ?? null,
    hrvBaseline,
    sleepScore,
    stressScore,
    daysSinceLastTraining,
  }, lang);
}

const RUN_TYPES = new Set<WorkoutActivityType>([
  WorkoutActivityType.running,
  WorkoutActivityType.walking,
  WorkoutActivityType.hiking,
  WorkoutActivityType.trackAndField,
  WorkoutActivityType.wheelchairWalkPace,
  WorkoutActivityType.wheelchairRunPace,
]);

const JUDO_TYPES = new Set<WorkoutActivityType>([
  WorkoutActivityType.martialArts,
  WorkoutActivityType.boxing,
  WorkoutActivityType.kickboxing,
  WorkoutActivityType.wrestling,
  WorkoutActivityType.taiChi,
]);

const GYM_TYPES = new Set<WorkoutActivityType>([
  WorkoutActivityType.functionalStrengthTraining,
  WorkoutActivityType.traditionalStrengthTraining,
  WorkoutActivityType.crossTraining,
  WorkoutActivityType.highIntensityIntervalTraining,
  WorkoutActivityType.coreTraining,
]);

const ACTIVITY_NAMES: Partial<Record<WorkoutActivityType, { de: string; en: string }>> = {
  [WorkoutActivityType.running]: { de: 'Laufen', en: 'Running' },
  [WorkoutActivityType.walking]: { de: 'Gehen', en: 'Walking' },
  [WorkoutActivityType.hiking]: { de: 'Wandern', en: 'Hiking' },
  [WorkoutActivityType.cycling]: { de: 'Radfahren', en: 'Cycling' },
  [WorkoutActivityType.handCycling]: { de: 'Handbike', en: 'Hand Cycling' },
  [WorkoutActivityType.swimming]: { de: 'Schwimmen', en: 'Swimming' },
  [WorkoutActivityType.rowing]: { de: 'Rudern', en: 'Rowing' },
  [WorkoutActivityType.elliptical]: { de: 'Crosstrainer', en: 'Elliptical' },
  [WorkoutActivityType.yoga]: { de: 'Yoga', en: 'Yoga' },
  [WorkoutActivityType.pilates]: { de: 'Pilates', en: 'Pilates' },
  [WorkoutActivityType.coreTraining]: { de: 'Core-Training', en: 'Core Training' },
  [WorkoutActivityType.stairClimbing]: { de: 'Treppensteigen', en: 'Stair Climbing' },
  [WorkoutActivityType.stairs]: { de: 'Treppensteigen', en: 'Stair Climbing' },
  [WorkoutActivityType.jumpRope]: { de: 'Seilspringen', en: 'Jump Rope' },
  [WorkoutActivityType.dance]: { de: 'Tanzen', en: 'Dance' },
  [WorkoutActivityType.cardioDance]: { de: 'Cardio-Tanz', en: 'Cardio Dance' },
  [WorkoutActivityType.basketball]: { de: 'Basketball', en: 'Basketball' },
  [WorkoutActivityType.soccer]: { de: 'Fußball', en: 'Soccer' },
  [WorkoutActivityType.tennis]: { de: 'Tennis', en: 'Tennis' },
  [WorkoutActivityType.golf]: { de: 'Golf', en: 'Golf' },
  [WorkoutActivityType.martialArts]: { de: 'Kampfsport', en: 'Martial Arts' },
  [WorkoutActivityType.boxing]: { de: 'Boxen', en: 'Boxen' },
  [WorkoutActivityType.kickboxing]: { de: 'Kickboxen', en: 'Kickboxing' },
  [WorkoutActivityType.wrestling]: { de: 'Ringen', en: 'Wrestling' },
  [WorkoutActivityType.taiChi]: { de: 'Tai Chi', en: 'Tai Chi' },
  [WorkoutActivityType.functionalStrengthTraining]: { de: 'Krafttraining', en: 'Strength Training' },
  [WorkoutActivityType.traditionalStrengthTraining]: { de: 'Krafttraining', en: 'Strength Training' },
  [WorkoutActivityType.crossTraining]: { de: 'Cross-Training', en: 'Cross Training' },
  [WorkoutActivityType.highIntensityIntervalTraining]: { de: 'HIIT', en: 'HIIT' },
  [WorkoutActivityType.mixedCardio]: { de: 'Cardio', en: 'Cardio' },
  [WorkoutActivityType.mixedMetabolicCardioTraining]: { de: 'Cardio', en: 'Cardio' },
  [WorkoutActivityType.flexibility]: { de: 'Dehnen', en: 'Flexibility' },
  [WorkoutActivityType.climbing]: { de: 'Klettern', en: 'Climbing' },
  [WorkoutActivityType.skatingSports]: { de: 'Skaten', en: 'Skating' },
  [WorkoutActivityType.snowSports]: { de: 'Wintersport', en: 'Snow Sports' },
  [WorkoutActivityType.crossCountrySkiing]: { de: 'Skilanglauf', en: 'Cross-Country Skiing' },
  [WorkoutActivityType.downhillSkiing]: { de: 'Skifahren', en: 'Downhill Skiing' },
  [WorkoutActivityType.snowboarding]: { de: 'Snowboarden', en: 'Snowboarding' },
  [WorkoutActivityType.waterFitness]: { de: 'Wassergymnastik', en: 'Water Fitness' },
  [WorkoutActivityType.waterPolo]: { de: 'Wasserball', en: 'Water Polo' },
  [WorkoutActivityType.gymnastics]: { de: 'Turnen', en: 'Gymnastics' },
  [WorkoutActivityType.mindAndBody]: { de: 'Achtsamkeit', en: 'Mind & Body' },
};

/** Ordnet einen HealthKit Workout-Typ einem App-internen Typ + lokalisiertem Namen zu. */
export function mapWorkoutActivityType(activityType: WorkoutActivityType, lang: Lang = 'de'): { name: string; type: 'gym' | 'run' | 'judo' | 'cardio' } {
  let type: 'gym' | 'run' | 'judo' | 'cardio' = 'cardio';
  if (RUN_TYPES.has(activityType)) type = 'run';
  else if (JUDO_TYPES.has(activityType)) type = 'judo';
  else if (GYM_TYPES.has(activityType)) type = 'gym';

  const names = ACTIVITY_NAMES[activityType];
  const name = names ? names[lang] : (lang === 'en' ? 'Workout' : 'Training');

  return { name, type };
}

function metersToKm(q?: { unit: string; quantity: number } | null): number | undefined {
  if (!q) return undefined;
  // HealthKit liefert totalDistance als Quantity mit unit "meters" (nicht "m") — siehe
  // WorkoutProxy.swift: Quantity(unit: "meters", quantity: ...HKUnit.meter()...).
  const isMeters = q.unit === 'm' || q.unit.toLowerCase().startsWith('meter');
  if (isMeters) return Math.round((q.quantity / 1000) * 100) / 100;
  return Math.round(q.quantity * 100) / 100;
}

/**
 * Zwei Apple-Health-Workouts gelten als dasselbe reale Training, wenn Aktivitätstyp,
 * Startzeit (±5 Min) und Dauer (±5 Min) übereinstimmen. Nötig weil Garmin/Watch bei
 * wiederholtem Sync mitunter mehrere HKWorkout-Objekte mit unterschiedlicher UUID
 * für dasselbe Training in Apple Health anlegen — reines UUID-Dedup reicht dann nicht.
 */
function isSameAppleHealthWorkout(
  a: { activityType?: number; date: string; duration: number },
  b: { activityType?: number; date: string; duration: number }
): boolean {
  return a.activityType === b.activityType &&
    Math.abs(new Date(a.date).getTime() - new Date(b.date).getTime()) <= 5 * 60000 &&
    Math.abs((a.duration ?? 0) - (b.duration ?? 0)) <= 5;
}

/** Bereinigt bereits gespeicherte Apple-Health-Duplikate (z.B. durch einen früheren Sync-Bug entstanden). */
function dedupeAppleHealthWorkouts(list: StoredWorkout[]): StoredWorkout[] {
  const kept: StoredWorkout[] = [];
  for (const w of list) {
    if (w.source === 'apple_health' && kept.some(k => k.source === 'apple_health' && isSameAppleHealthWorkout(k, w))) {
      continue;
    }
    kept.push(w);
  }
  return kept;
}

/**
 * Repariert bereits gespeicherte Distanzen, die durch den früheren "meters" vs. "m"
 * Einheiten-Bug fälschlich unskaliert (in Metern statt Kilometern) abgespeichert wurden
 * — z.B. 5000 statt 5 für einen 5km-Lauf. Kein realistisches Einzeltraining kommt auf
 * >500km, daher ist das ein sicherer Indikator für den alten Bug.
 */
function repairImplausibleDistances(list: StoredWorkout[]): { list: StoredWorkout[]; changed: boolean } {
  let changed = false;
  const fixed = list.map(w => {
    if (w.source === 'apple_health' && w.distance != null && w.distance > 500) {
      changed = true;
      return { ...w, distance: Math.round((w.distance / 1000) * 100) / 100 };
    }
    return w;
  });
  return { list: fixed, changed };
}

let workoutSyncInProgress = false;

/** Importiert Apple Health Workouts der letzten 30 Tage in den `workouts` AsyncStorage-Eintrag (mit Duplikat-Prüfung). */
export async function syncAppleHealthWorkouts(): Promise<{ added: number }> {
  if (!isHealthKitAvailable()) return { added: 0 };
  // Verhindert überlappende Läufe (z.B. Training-Tab-Focus + Background-Sync gleichzeitig),
  // die andernfalls beide auf demselben veralteten AsyncStorage-Stand rechnen würden.
  if (workoutSyncInProgress) return { added: 0 };
  workoutSyncInProgress = true;
  try {
    return await syncAppleHealthWorkoutsInternal();
  } finally {
    workoutSyncInProgress = false;
  }
}

async function syncAppleHealthWorkoutsInternal(): Promise<{ added: number }> {
  const ok = await initHealthKit();
  if (!ok) return { added: 0 };

  const since = new Date();
  since.setDate(since.getDate() - 30);

  let hkWorkouts: ReadonlyArray<{
    uuid: string;
    startDate: Date;
    workoutActivityType: WorkoutActivityType;
    duration: { unit: string; quantity: number };
    totalEnergyBurned?: { unit: string; quantity: number };
    totalDistance?: { unit: string; quantity: number };
  }>;
  try {
    hkWorkouts = await queryWorkoutSamples({
      filter: { date: { startDate: since, endDate: new Date() } },
      limit: 100,
      ascending: false,
    });
  } catch {
    return { added: 0 };
  }

  const lang: Lang = 'de';

  const raw = await AsyncStorage.getItem(WORKOUTS_KEY);
  const stored: StoredWorkout[] = raw ? JSON.parse(raw) : [];
  let existing = dedupeAppleHealthWorkouts(stored);
  const repair = repairImplausibleDistances(existing);
  existing = repair.list;
  let refreshed = repair.changed;

  const newOnes: StoredWorkout[] = [];
  for (const w of hkWorkouts) {
    const id = `hk_${w.uuid}`;
    const durationMin = Math.round((w.duration?.quantity ?? 0) / 60);
    if (durationMin <= 0) continue;

    const freshDistance = metersToKm(w.totalDistance);
    const freshCalories = w.totalEnergyBurned ? Math.round(w.totalEnergyBurned.quantity) : undefined;
    const startDate = new Date(w.startDate);
    const endDate = new Date(startDate.getTime() + (w.duration?.quantity ?? 0) * 1000);

    // Bereits importiert: Distanz/Kalorien/Dauer mit den aktuell aus HealthKit gelesenen
    // Werten auffrischen — behebt Altbestände, die durch einen früheren Bug (z.B. die
    // "meters" vs. "m" Einheitenverwechslung) falsch abgespeichert wurden. avgHeartRate wird
    // nur einmalig nachgeholt (undefined = vor diesem Feature importiert, noch nie versucht),
    // nicht bei jedem Sync erneut abgefragt — null bleibt null (Apple Health hat keine Daten).
    const existingIdx = existing.findIndex(e => e.id === id);
    if (existingIdx !== -1) {
      const e = existing[existingIdx];
      const nextAvgHR = e.avgHeartRate === undefined
        ? await fetchAvgHeartRateInWindow(startDate, endDate)
        : e.avgHeartRate;
      if (e.distance !== freshDistance || e.calories !== freshCalories || e.duration !== durationMin || nextAvgHR !== e.avgHeartRate) {
        existing[existingIdx] = { ...e, distance: freshDistance, calories: freshCalories, duration: durationMin, avgHeartRate: nextAvgHR };
        refreshed = true;
      }
      continue;
    }

    const startDay = startDate.toISOString().slice(0, 10);
    const dupManual = existing.some(e =>
      e.source !== 'apple_health' &&
      e.date.slice(0, 10) === startDay &&
      Math.abs((e.duration ?? 0) - durationMin) <= 10
    );
    if (dupManual) continue;

    const candidate = { activityType: w.workoutActivityType, date: startDate.toISOString(), duration: durationMin };
    const dupAppleHealth = [...existing, ...newOnes].some(e =>
      e.source === 'apple_health' && isSameAppleHealthWorkout(e, candidate)
    );
    if (dupAppleHealth) continue;

    const { name, type } = mapWorkoutActivityType(w.workoutActivityType, lang);
    const avgHeartRate = await fetchAvgHeartRateInWindow(startDate, endDate);

    newOnes.push({
      id,
      date: startDate.toISOString(),
      name,
      exercises: [],
      duration: durationMin,
      intensity: 3,
      type,
      source: 'apple_health',
      activityType: w.workoutActivityType,
      calories: freshCalories,
      distance: freshDistance,
      avgHeartRate,
    });
  }

  if (newOnes.length > 0 || refreshed || existing.length !== stored.length) {
    const merged = [...newOnes, ...existing].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    await AsyncStorage.setItem(WORKOUTS_KEY, JSON.stringify(merged));
  }

  return { added: newOnes.length };
}

interface CalorieEntry { id: string; time: string; kcal: number; label: string; }
interface BatteryData { level: number; calorieEntries: CalorieEntry[]; date: string; }

function isToday(dateStr: string): boolean {
  return new Date(dateStr).toDateString() === new Date().toDateString();
}

/**
 * Body Battery Level 0-100. Einzige Quelle der Wahrheit für die Berechnung —
 * wird sowohl von recalcBodyBattery() (Hintergrund-Sync) als auch von app/battery.tsx (manuelle Einträge) verwendet.
 * Basis = Sleep Score * 0.85 (Aufladung durch Schlaf).
 * Drain = (manuelle kcal + aktive Kalorien) / 100 * 1.5  +  Grundumsatz / 100 * 0.4  +  Stress-Anteil (Stress Score 0-100 / 20 * 4).
 * Grundumsatz (Basal Energy, ~1500-2000 kcal/Tag) bekommt bewusst einen deutlich kleineren Faktor
 * als aktive Kalorien/manuelle Einträge — sonst dominiert reines Wachsein den Drain (Basal ist
 * typischerweise 2-4× so hoch wie Active Energy), und ein Ruhetag ohne jede Belastung würde
 * genauso stark entladen wie ein harter Trainingstag. Analog zu Garmin Body Battery, wo Ruhe kaum
 * drained und der Hauptanteil aus tatsächlicher Aktivität/Stress kommt.
 */
/** Battery-Drain durch aktive Kalorien (manuell + Apple Health Active Energy). Auch für die
 * Anzeige einzelner Drain-Posten in battery.tsx genutzt, damit dort nicht dieselbe Formel
 * nochmal für die reine Darstellung nachgerechnet wird. */
export function calcActiveDrain(activeKcal: number): number {
  return Math.round((activeKcal / 100) * 1.5);
}

/** Battery-Drain durch Grundumsatz (Apple Health Basal Energy). */
export function calcBasalDrain(basalEnergy: number): number {
  return Math.round((basalEnergy / 100) * 0.4);
}

/** Battery-Drain durch Stress-Score. Ohne Stress-Score (null/undefined) greift ein moderater
 * Default (Skala 3 von 5) statt 0 — kein Datenpunkt heißt nicht "kein Stress". */
export function calcStressDrain(stressScore: number | null | undefined): number {
  const stressVal = stressScore != null ? stressScore / 20 : 3;
  return Math.round(stressVal * 4);
}

export function calcBatteryLevel(params: {
  sleepScore: number;
  calorieEntries: { kcal: number }[];
  activeEnergy?: number | null;
  basalEnergy?: number | null;
  stressScore?: number | null;
}): number {
  const base = Math.round(params.sleepScore * 0.85);
  const manualKcal = params.calorieEntries.reduce((sum, e) => sum + e.kcal, 0);
  const activeEnergy = params.activeEnergy ?? 0;
  const basalEnergy = params.basalEnergy ?? 0;
  const activeDrain = calcActiveDrain(manualKcal + activeEnergy);
  const basalDrain = calcBasalDrain(basalEnergy);
  const stressDrain = calcStressDrain(params.stressScore);
  return Math.max(0, Math.min(100, base - activeDrain - basalDrain - stressDrain));
}

// Gemeinsame Sperre für alle Funktionen, die lesend+schreibend auf HEALTH_KEY/SLEEP_KEY/
// BATTERY_KEY zugreifen (recalcBodyBattery, fetchAndImportHealthData, saveManualHRV,
// syncAllHealthData) — verhindert Lost Updates, wenn z.B. der automatische Hintergrund-Sync
// (App-Foreground) gleichzeitig mit einer manuellen Nutzeraktion (Battery-Screen, HRV-Eingabe)
// läuft. Dieselbe Idee wie workoutSyncInProgress für syncAppleHealthWorkouts(), nur für diese
// drei Storage-Keys. Die "*Internal"-Varianten führen die eigentliche Arbeit ohne eigene
// Sperrprüfung aus, damit sich die Funktionen gegenseitig aufrufen können (z.B. saveManualHRV()
// → recalcBodyBattery()), ohne sich selbst auszusperren.
let healthDataSyncInProgress = false;

async function recalcBodyBatteryInternal(): Promise<void> {
  const [rawSleep, rawBattery, rawHealth] = await Promise.all([
    AsyncStorage.getItem(SLEEP_KEY),
    AsyncStorage.getItem(BATTERY_KEY),
    AsyncStorage.getItem(HEALTH_KEY),
  ]);

  let sleepScore = 0;
  if (rawSleep) {
    const s = JSON.parse(rawSleep);
    if (isToday(s.date) && typeof s.sleepScore === 'number') sleepScore = s.sleepScore;
  }

  const hist: DayHealth[] = rawHealth ? JSON.parse(rawHealth) : [];
  const todayKey = new Date().toISOString().slice(0, 10);
  const todayEntry = hist.find(h => h.date === todayKey);
  const { hrvBaseline, rhrBaseline } = computeBaselines(hist, todayKey);
  const stressScore = calcStressScore(todayEntry?.hrv ?? null, hrvBaseline, todayEntry?.restingHR ?? null, rhrBaseline);

  let battery: BatteryData;
  if (rawBattery) {
    const b: BatteryData = JSON.parse(rawBattery);
    battery = isToday(b.date) ? b : { level: 0, calorieEntries: [], date: new Date().toISOString() };
  } else {
    battery = { level: 0, calorieEntries: [], date: new Date().toISOString() };
  }

  battery.level = calcBatteryLevel({
    sleepScore,
    calorieEntries: battery.calorieEntries,
    activeEnergy: todayEntry?.activeEnergy,
    basalEnergy: todayEntry?.basalEnergy,
    stressScore,
  });

  await AsyncStorage.setItem(BATTERY_KEY, JSON.stringify(battery));
}

/** Berechnet Body Battery neu basierend auf Schlaf, Stress Score und heutigem Kalorienverbrauch (manuell + Apple Health, aktiv + Grundumsatz). */
export async function recalcBodyBattery(): Promise<void> {
  if (healthDataSyncInProgress) return;
  healthDataSyncInProgress = true;
  try {
    await recalcBodyBatteryInternal();
  } finally {
    healthDataSyncInProgress = false;
  }
}

async function fetchAndImportHealthDataInternal(): Promise<{ success: boolean; message: string }> {
  if (!isHealthKitAvailable()) {
    return { success: false, message: 'Apple Health ist auf diesem Gerät nicht verfügbar.' };
  }

  const ok = await initHealthKit();
  if (!ok) return { success: false, message: 'Zugriff auf Apple Health wurde nicht gewährt.' };

  const [restingHR, sleep, steps, activeEnergy, basalEnergy] = await Promise.all([
    fetchLatestRestingHeartRate(),
    fetchLastNightSleepDetails(),
    fetchTodaySteps(),
    fetchTodayActiveEnergy(),
    fetchTodayBasalEnergy(),
  ]);

  const todayKey = new Date().toISOString().slice(0, 10);
  const raw = await AsyncStorage.getItem(HEALTH_KEY);
  let hist: DayHealth[] = raw ? JSON.parse(raw) : [];
  const existing = hist.find(h => h.date === todayKey);

  const merged: DayHealth = {
    date: todayKey,
    // HRV kommt nicht mehr aus Apple Health, sondern ausschließlich aus der manuellen Eingabe
    // (saveManualHRV) — hier daher nur der bereits gespeicherte Wert, nie überschrieben.
    hrv: existing?.hrv ?? null,
    restingHR: restingHR ?? existing?.restingHR ?? null,
    sleepHours: sleep?.hours ?? existing?.sleepHours ?? 0,
    sleepQuality: existing?.sleepQuality ?? 3,
    recoveryScore: existing?.recoveryScore ?? 0,
    stressScore: existing?.stressScore ?? null,
    steps: steps ?? existing?.steps ?? null,
    activeEnergy: activeEnergy ?? existing?.activeEnergy ?? null,
    basalEnergy: basalEnergy ?? existing?.basalEnergy ?? null,
    bodyweight: existing?.bodyweight ?? null,
    notes: existing?.notes ?? '',
  };

  const hrvVals = hist.filter(h => h.hrv !== null && h.date !== todayKey).map(h => h.hrv as number);
  const avgHRV = hrvVals.length ? hrvVals.reduce((a, b) => a + b, 0) / hrvVals.length : null;
  merged.recoveryScore = calcRecovery(merged, avgHRV);

  const { hrvBaseline, rhrBaseline } = computeBaselines(hist, todayKey);
  merged.stressScore = calcStressScore(merged.hrv, hrvBaseline, merged.restingHR, rhrBaseline);

  hist = existing ? hist.map(h => h.date === todayKey ? merged : h) : [merged, ...hist];
  await AsyncStorage.setItem(HEALTH_KEY, JSON.stringify(hist));

  if (sleep) {
    const rawLastSleep = await AsyncStorage.getItem(SLEEP_KEY);
    const existingSleep = rawLastSleep ? JSON.parse(rawLastSleep) : {};

    const schlafMin = Math.round(sleep.hours * 60);
    // HRV ist reine manuelle Eingabe (saveManualHRV) und gilt nur für den Tag, an dem sie
    // eingetragen wurde — ein Sync anderer Schlafwerte (Phasen, Puls) darf den HRV-Wert eines
    // VERGANGENEN Tages nicht auf den neuen Tag übertragen, sonst "klebt" der Wert für immer.
    const hrvVal: number | null = isToday(existingSleep.date) ? (existingSleep.hrv ?? null) : null;
    const tiefsterPuls: number | null = restingHR ?? null;
    const avgPuls = sleep.avgHeartRate ?? existingSleep.avgPuls ?? null;

    const sleepScore = calculateSleepScore({
      schlafMin,
      tiefZeit: sleep.deepMin,
      remZeit: sleep.remMin,
      hrv: hrvVal,
      tiefsterPuls,
      avgPuls: avgPuls ?? 0,
    });

    await AsyncStorage.setItem(SLEEP_KEY, JSON.stringify({
      ...existingSleep,
      date: sleep.endDate,
      schlafStunden: sleep.hours,
      schlafMin,
      deep: sleep.deepMin,
      rem: sleep.remMin,
      light: sleep.lightMin,
      awake: sleep.awakeMin,
      deepZeit: sleep.deepMin / 60,
      remZeit: sleep.remMin / 60,
      avgPuls: avgPuls ?? existingSleep.avgPuls,
      tiefsterPuls,
      restingHR: tiefsterPuls,
      hrv: hrvVal,
      sleepScore,
      bedtime: sleep.startDate,
      wakeTime: sleep.endDate,
      source: 'apple_health',
    }));
  }

  await AsyncStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());

  return { success: true, message: 'Apple Health Daten synchronisiert.' };
}

export async function fetchAndImportHealthData(): Promise<{ success: boolean; message: string }> {
  if (healthDataSyncInProgress) {
    return { success: false, message: 'Synchronisierung läuft bereits — bitte kurz warten.' };
  }
  healthDataSyncInProgress = true;
  try {
    return await fetchAndImportHealthDataInternal();
  } finally {
    healthDataSyncInProgress = false;
  }
}

export async function getLastHealthSync(): Promise<string | null> {
  return AsyncStorage.getItem(LAST_SYNC_KEY);
}

/**
 * Speichert einen manuell eingetragenen HRV-Wert für heute und aktualisiert alle davon
 * abhängigen Werte — dieselben Berechnungen, die früher beim automatischen Apple-Health-HRV-Fetch
 * liefen (Recovery Score in der Tages-Historie, Sleep Score im letzten Schlafeintrag, Body
 * Battery), jetzt ausgelöst durch die manuelle Eingabe statt durch einen HealthKit-Fetch.
 */
async function saveManualHRVInternal(value: number): Promise<void> {
  const todayKey = new Date().toISOString().slice(0, 10);

  const raw = await AsyncStorage.getItem(HEALTH_KEY);
  let hist: DayHealth[] = raw ? JSON.parse(raw) : [];
  const existing = hist.find(h => h.date === todayKey);
  const updated: DayHealth = existing
    ? { ...existing, hrv: value }
    : { date: todayKey, hrv: value, restingHR: null, sleepHours: 0, sleepQuality: 3, recoveryScore: 0, bodyweight: null, notes: '' };

  const hrvVals = hist.filter(h => h.hrv !== null && h.date !== todayKey).map(h => h.hrv as number);
  const avgHRV = hrvVals.length ? hrvVals.reduce((a, b) => a + b, 0) / hrvVals.length : null;
  updated.recoveryScore = calcRecovery(updated, avgHRV);

  const { hrvBaseline, rhrBaseline } = computeBaselines(hist, todayKey);
  updated.stressScore = calcStressScore(updated.hrv, hrvBaseline, updated.restingHR, rhrBaseline);

  hist = existing ? hist.map(h => h.date === todayKey ? updated : h) : [updated, ...hist];
  await AsyncStorage.setItem(HEALTH_KEY, JSON.stringify(hist));

  const rawSleep = await AsyncStorage.getItem(SLEEP_KEY);
  if (rawSleep) {
    const sleep = JSON.parse(rawSleep);
    if (isToday(sleep.date)) {
      const schlafMin = sleep.schlafMin ?? Math.round((sleep.schlafStunden ?? 0) * 60);
      const sleepScore = calculateSleepScore({
        schlafMin,
        tiefZeit: sleep.deep ?? 0,
        remZeit: sleep.rem ?? 0,
        hrv: value,
        tiefsterPuls: sleep.tiefsterPuls ?? sleep.restingHR ?? null,
        avgPuls: sleep.avgPuls ?? 0,
      });
      await AsyncStorage.setItem(SLEEP_KEY, JSON.stringify({ ...sleep, hrv: value, sleepScore }));
    }
  }

  await recalcBodyBatteryInternal();
}

/**
 * Wartet, bis die gemeinsame Health-Sperre frei ist. Nötig für NUTZERAUSGELÖSTE Schreibzugriffe:
 * ein Hintergrund-Sync darf übersprungen werden (er läuft gleich wieder), eine manuelle Eingabe
 * darf NICHT stillschweigend verloren gehen. Gibt false zurück, wenn die Sperre im Zeitfenster
 * nicht frei wird — der Aufrufer muss das dann sichtbar machen.
 */
async function waitForHealthLock(timeoutMs = 4000): Promise<boolean> {
  const started = Date.now();
  while (healthDataSyncInProgress) {
    if (Date.now() - started > timeoutMs) return false;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return true;
}

/** Gibt zurück, ob der Wert tatsächlich gespeichert wurde. */
export async function saveManualHRV(value: number): Promise<boolean> {
  if (!(await waitForHealthLock())) return false;
  healthDataSyncInProgress = true;
  try {
    await saveManualHRVInternal(value);
    return true;
  } finally {
    healthDataSyncInProgress = false;
  }
}

const BACKGROUND_TYPES = [
  'HKQuantityTypeIdentifierRestingHeartRate',
  'HKQuantityTypeIdentifierStepCount',
  'HKQuantityTypeIdentifierActiveEnergyBurned',
  'HKQuantityTypeIdentifierBasalEnergyBurned',
  'HKCategoryTypeIdentifierSleepAnalysis',
  'HKWorkoutTypeIdentifier',
] as const;

let activeSubscriptions: { remove: () => boolean }[] = [];

/** Führt einen vollständigen Health-Sync durch: Vitalwerte, Body Battery, Apple Health Workouts. */
export async function syncAllHealthData(): Promise<void> {
  // Nutzt dieselbe Sperre wie fetchAndImportHealthData()/recalcBodyBattery()/saveManualHRV()
  // (statt einer eigenen), da alle denselben HEALTH_KEY/SLEEP_KEY/BATTERY_KEY-Datenbestand
  // lesen+schreiben — zwei getrennte Sperren würden eine Überlappung zwischen Hintergrund-Sync
  // und einer der drei manuellen Funktionen nicht verhindern. Ruft die "*Internal"-Varianten
  // direkt auf, da die Sperre hier bereits gehalten wird.
  if (healthDataSyncInProgress) return;
  healthDataSyncInProgress = true;
  try {
    await fetchAndImportHealthDataInternal();
    await syncAppleHealthWorkouts();
    await recalcBodyBatteryInternal();
  } catch {
    // ignore — best effort background sync
  } finally {
    healthDataSyncInProgress = false;
  }
}

/**
 * Aktiviert HealthKit Background Delivery für Puls, Schritte, Kalorien, HRV, Schlaf und Workouts
 * und richtet Listener ein, die bei neuen Daten automatisch einen vollständigen Sync auslösen.
 */
export async function startHealthAutoSync(): Promise<void> {
  try {
    if (!isHealthKitAvailable()) return;
    const ok = await initHealthKit();
    if (!ok) return;

    for (const type of BACKGROUND_TYPES) {
      try {
        await enableBackgroundDelivery(type, UpdateFrequency.immediate);
      } catch {
        // ignore unsupported types
      }
    }

    activeSubscriptions.forEach(s => { try { s.remove(); } catch { /* ignore */ } });
    activeSubscriptions = BACKGROUND_TYPES.map(type =>
      subscribeToChanges(type, () => { syncAllHealthData().catch(() => {}); })
    );

    await syncAllHealthData();
  } catch {
    // HealthKit unavailable/unauthorized — app must continue without it
  }
}

export function stopHealthAutoSync(): void {
  activeSubscriptions.forEach(s => { try { s.remove(); } catch { /* ignore */ } });
  activeSubscriptions = [];
}

export { isHealthKitAvailable };
export type { DayHealth };
