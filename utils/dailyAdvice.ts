// utils/dailyAdvice.ts
// Die Tagesempfehlung. Reine Funktion, damit jede Regel einzeln testbar ist.
//
// Grundsätze:
//  - Eine Empfehlung, keine Diagnose. Kein medizinischer Ton, keine Alarmwörter.
//  - Jeder Grund nennt eine konkrete Zahl, damit nachvollziehbar bleibt, woher er kommt.
//  - Fehlt die Datengrundlage, sagt die Karte das offen und gibt nur die Empfehlung,
//    die ohne diese Daten haltbar ist — insbesondere wird dann nie zu "hart trainieren"
//    geraten, weil dafür die Gegenprobe fehlt.
//
// Bewusst ohne React-Native-Importe, damit das Modul unter ts-jest läuft.

import { journalTagLabel } from './journalInsights';
import { MONOTONY_HIGH } from './trainingLoad';

export type AdviceLevel = 'push' | 'normal' | 'locker' | 'ruhe';

export interface AdviceInput {
  /** Erholungs-Score 0-100 von heute, null wenn keine Grundlage vorliegt. */
  recovery: number | null;
  /** HRV-Abweichung zur eigenen Baseline in Prozent, null wenn nicht vergleichbar. */
  hrvDeltaPct: number | null;
  /** Ist die HRV-Baseline belastbar (mindestens 5 Messwerte)? */
  hrvBaselineReady: boolean;
  /** Wurde HRV heute im Morgen-Check bewusst übersprungen? */
  hrvSkippedToday: boolean;
  /** HRV-Variationskoeffizient in Prozent, null wenn nicht berechenbar. */
  hrvCvPct: number | null;
  /** Ruhepuls-Abweichung zur eigenen Baseline in bpm, null wenn nicht vergleichbar. */
  restingHRDeltaBpm: number | null;
  /** HRV deutlich unter und Ruhepuls deutlich über der Baseline, am selben Tag. */
  earlyWarningActive: boolean;
  /** Aufgelaufenes Schlafdefizit in Stunden, null wenn unbekannt. */
  sleepDebtHours: number | null;
  /** Foster-Monotonie der letzten Tage, null bei gleichförmiger oder fehlender Last. */
  monotony: number | null;
  /** Belastung der letzten 7 Tage in Prozent der eigenen Gewohnheit, null wenn unbekannt. */
  loadPercent: number | null;
  /** Tag-IDs aus dem Morgen-Check, beziehen sich auf gestern. */
  yesterdayTags: string[];
  /**
   * Wurde heute bereits trainiert? Die App kennt keinen Trainingsplan in die Zukunft,
   * deshalb reagiert die Empfehlung auf das, was heute schon passiert ist, statt
   * eine geplante Einheit zu unterstellen.
   */
  trainedToday: boolean;
}

export interface AdviceReason {
  key: string;
  text: string;
}

export interface DailyAdvice {
  level: AdviceLevel;
  headline: string;
  /** Ein bis drei Gründe, jeder mit konkreter Zahl wo möglich. */
  reasons: AdviceReason[];
  /** true, wenn wesentliche Daten fehlen. */
  limitedData: boolean;
  /** Was genau fehlt — wird in der Karte angezeigt. */
  limitedDataNote: string | null;
}

// ─── Schwellen ────────────────────────────────────────────────────────────────

/** Unter diesem Erholungs-Score wird nicht mehr zu normalem Training geraten. */
export const RECOVERY_VERY_LOW = 35;
/** Ab hier gilt die Erholung als gut genug für eine harte Einheit. */
export const RECOVERY_HIGH = 75;
/** Unter diesem Wert reicht es nicht mehr für "push". */
export const RECOVERY_OK = 55;

/** Schlafdefizit, ab dem die Empfehlung heruntergestuft wird. */
export const SLEEP_DEBT_HIGH_HOURS = 6;
/** Schlafdefizit, ab dem es erwähnt, aber nicht heruntergestuft wird. */
export const SLEEP_DEBT_MODERATE_HOURS = 3;

/**
 * Belastung in Prozent der eigenen Gewohnheit, ab der die Woche als deutlich härter gilt.
 * Ersetzt eine absolute Strain-Schwelle: Strain skaliert mit dem Umfang, ein fixer Wert
 * wäre für Einsteiger und Leistungssportler gleichzeitig falsch.
 */
export const LOAD_HIGH_PERCENT = 140;

/** HRV-Schwankung, ab der sie als erhöht gilt (grobe Orientierung, kein Cutoff). */
export const HRV_CV_HIGH_PERCENT = 15;

const HEADLINES: Record<AdviceLevel, string> = {
  push: 'Guter Tag für eine harte Einheit',
  normal: 'Normales Training',
  locker: 'Heute locker',
  ruhe: 'Heute Ruhetag',
};

function headlineFor(level: AdviceLevel, trainedToday: boolean): string {
  if (trainedToday && (level === 'ruhe' || level === 'locker')) {
    return level === 'ruhe'
      ? 'Für heute reicht es'
      : 'Den Rest des Tages locker';
  }
  if (trainedToday && level === 'push') return 'Es wäre noch Luft für mehr';
  return HEADLINES[level];
}

function limitedDataNoteFor(input: AdviceInput): string | null {
  if (input.recovery === null) {
    return 'Für heute fehlen noch Werte — das ist nur eine grobe Einordnung.';
  }
  if (input.hrvSkippedToday) {
    return 'HRV heute übersprungen — die Einschätzung stützt sich auf Schlaf und Ruhepuls.';
  }
  if (!input.hrvBaselineReady) {
    return 'Deine HRV-Baseline ist noch im Aufbau — Vergleiche sind noch nicht belastbar.';
  }
  return null;
}

/**
 * Baut die Tagesempfehlung. Die Regeln werden von oben nach unten geprüft, die erste
 * zutreffende gewinnt. Die Gründe werden unabhängig davon gesammelt, damit auch bei
 * "normal" sichtbar ist, was mit hineingespielt hat.
 */
export function buildDailyAdvice(input: AdviceInput): DailyAdvice {
  const reasons: AdviceReason[] = [];
  const limitedDataNote = limitedDataNoteFor(input);
  const limitedData = limitedDataNote !== null;

  const push = (key: string, text: string) => {
    if (reasons.length < 3 && !reasons.some(r => r.key === key)) reasons.push({ key, text });
  };

  let level: AdviceLevel;

  // 1 — Krankheit schlägt alles andere.
  if (input.yesterdayTags.includes('krank')) {
    level = 'ruhe';
    push('krank', `Du hast gestern „${journalTagLabel('krank')}" eingetragen.`);
  }

  // 2 — Frühwarnsignal: HRV runter und Ruhepuls hoch am selben Tag.
  else if (input.earlyWarningActive) {
    level = input.recovery !== null && input.recovery < 50 ? 'ruhe' : 'locker';
    const parts: string[] = [];
    if (input.hrvDeltaPct !== null) parts.push(`HRV ${input.hrvDeltaPct} %`);
    if (input.restingHRDeltaBpm !== null) parts.push(`Ruhepuls ${input.restingHRDeltaBpm > 0 ? '+' : ''}${input.restingHRDeltaBpm} bpm`);
    push(
      'earlyWarning',
      parts.length > 0
        ? `HRV niedriger und Ruhepuls höher als dein Schnitt (${parts.join(', ')}).`
        : 'HRV niedriger und Ruhepuls höher als dein Schnitt.',
    );
  }

  // 3 — Erholung sehr niedrig.
  else if (input.recovery !== null && input.recovery < RECOVERY_VERY_LOW) {
    level = 'locker';
    push('recoveryLow', `Erholung bei ${input.recovery} von 100.`);
  }

  // 4 — Gleichförmige oder ungewöhnlich hohe Belastung.
  else if (
    (input.monotony !== null && input.monotony >= MONOTONY_HIGH) ||
    (input.loadPercent !== null && input.loadPercent >= LOAD_HIGH_PERCENT)
  ) {
    level = 'locker';
    if (input.monotony !== null && input.monotony >= MONOTONY_HIGH) {
      push('monotony', `Monotonie bei ${input.monotony.toFixed(1)} — deine Tage ähneln sich stark.`);
    }
    if (input.loadPercent !== null && input.loadPercent >= LOAD_HIGH_PERCENT) {
      push('load', `Diese Woche ${input.loadPercent} % deiner üblichen Belastung.`);
    }
  }

  // 5 — Schlafdefizit.
  else if (input.sleepDebtHours !== null && input.sleepDebtHours >= SLEEP_DEBT_HIGH_HOURS) {
    level = 'locker';
    push('sleepDebt', `${input.sleepDebtHours.toFixed(1)} h Schlafdefizit aufgelaufen — heute früher ins Bett.`);
  }

  // 6 — Alles im Rahmen und gut erholt.
  else if (
    !limitedData &&
    input.recovery !== null &&
    input.recovery >= RECOVERY_HIGH
  ) {
    level = 'push';
    push('recoveryHigh', `Erholung bei ${input.recovery} von 100.`);
    if (input.hrvDeltaPct !== null && input.hrvDeltaPct >= 0) {
      push('hrv', `HRV ${input.hrvDeltaPct} % über deinem Schnitt.`);
    }
  }

  // 7 — Sonst normal.
  else {
    level = 'normal';
    if (input.recovery !== null) {
      push('recovery', `Erholung bei ${input.recovery} von 100.`);
    }
  }

  // Ergänzende Gründe, die das Niveau nicht ändern, aber Kontext geben.
  if (
    level !== 'push' &&
    input.sleepDebtHours !== null &&
    input.sleepDebtHours >= SLEEP_DEBT_MODERATE_HOURS &&
    input.sleepDebtHours < SLEEP_DEBT_HIGH_HOURS
  ) {
    push('sleepDebtMild', `${input.sleepDebtHours.toFixed(1)} h Schlafdefizit — heute früher ins Bett.`);
  }

  if (input.hrvCvPct !== null && input.hrvCvPct > HRV_CV_HIGH_PERCENT) {
    push('hrvCv', `HRV schwankt zurzeit stark (${input.hrvCvPct} %).`);
  }

  const otherTags = input.yesterdayTags.filter(t => t !== 'krank');
  if (otherTags.length > 0 && reasons.length < 3) {
    const labels = otherTags.slice(0, 2).map(journalTagLabel).join(', ');
    push('tags', `Gestern eingetragen: ${labels}.`);
  }

  if (reasons.length === 0) {
    push('noData', 'Es liegen noch zu wenige Werte für eine Begründung vor.');
  }

  return {
    level,
    headline: headlineFor(level, input.trainedToday),
    reasons,
    limitedData,
    limitedDataNote,
  };
}
