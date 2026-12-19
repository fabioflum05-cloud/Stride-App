// utils/daySummary.ts
// Der eine Satz unter den drei Ringen. Regelbasiert, damit er vorhersehbar ist und
// getestet werden kann — und bewusst kurz: ein Hauptbefund plus höchstens ein Zusatz.
//
// Keine Diagnosen, keine Ausrufezeichen, kein medizinischer Ton. Wenn Daten fehlen,
// sagt der Satz das, statt eine Lücke zu überspielen.
//
// Bewusst ohne React-Native-Importe, damit das Modul unter ts-jest läuft.

export interface DaySummaryInput {
  /** Sleep Score 0-100 von heute, null wenn keine Schlafdaten vorliegen. */
  sleepScore: number | null;
  /** Erholungs-Score 0-100 von heute, null wenn die Grundlage fehlt. */
  recovery: number | null;
  /** Belastung der letzten 7 Tage in Prozent der eigenen Gewohnheit, null wenn unbekannt. */
  loadPercent: number | null;
  /** true, wenn der Morgen-Check heute noch offen ist. */
  morningPending: boolean;
}

/** Ab hier gilt die Woche als deutlich härter bzw. deutlich ruhiger als gewohnt. */
export const LOAD_HIGH_PERCENT = 130;
export const LOAD_LOW_PERCENT = 70;

function recoveryClause(recovery: number): string {
  if (recovery >= 75) return 'Du bist heute gut erholt';
  if (recovery >= 50) return 'Deine Erholung liegt heute im Mittelfeld';
  if (recovery >= 35) return 'Deine Erholung ist heute gedämpft';
  return 'Dein Körper ist heute kaum erholt';
}

function sleepClause(sleepScore: number): string {
  if (sleepScore >= 75) return 'Die Nacht war gut';
  if (sleepScore >= 50) return 'Die Nacht war okay';
  return 'Die Nacht war kurz oder unruhig';
}

function loadAddition(loadPercent: number): string | null {
  if (loadPercent >= LOAD_HIGH_PERCENT) return 'deine Woche war deutlich härter als üblich';
  if (loadPercent <= LOAD_LOW_PERCENT) return 'deine Woche war ruhiger als üblich';
  return null;
}

/**
 * Baut den Tagessatz. Reihenfolge der Entscheidungen:
 *  1. Nichts bekannt → ehrlich sagen, dass es nichts zu zeigen gibt.
 *  2. Hauptbefund aus der Erholung; fehlt sie, ersatzweise aus dem Schlaf.
 *  3. Höchstens ein Zusatz aus der Wochenbelastung.
 */
export function buildDaySummary(input: DaySummaryInput): string {
  const { sleepScore, recovery, loadPercent, morningPending } = input;

  if (recovery === null && sleepScore === null) {
    if (morningPending) {
      return 'Für heute fehlen noch Werte — der Morgen-Check dauert keine 20 Sekunden.';
    }
    if (loadPercent !== null) {
      const addition = loadAddition(loadPercent);
      return addition
        ? `Noch keine Werte für heute, ${addition}.`
        : 'Noch keine Werte für heute.';
    }
    return 'Noch keine Werte für heute.';
  }

  const main = recovery !== null
    ? recoveryClause(recovery)
    : sleepClause(sleepScore as number);

  const addition = loadPercent !== null ? loadAddition(loadPercent) : null;

  // Hinweis auf den offenen Morgen-Check hat Vorrang vor dem Belastungs-Zusatz:
  // er ist die Handlung, die gerade ansteht.
  if (morningPending && recovery === null) {
    return `${main}. HRV fehlt noch — trag den Morgen-Check ein.`;
  }

  return addition ? `${main}, ${addition}.` : `${main}.`;
}
