// utils/journalInsights.ts
// Journal-Tags und die Typen für die spätere Auswirkungs-Auswertung.
//
// Stand: nur Tags und Typen. Die eigentliche Auswertung (Vergleich der Folgetag-Werte
// zwischen Tagen MIT und Tagen OHNE einen Tag) kommt erst, wenn genug Tage gesammelt
// sind — vorher gäbe es nichts auszuwerten. Die Schwellen stehen hier schon fest,
// damit die UI "noch 2 Tage" korrekt anzeigen kann.
//
// Bewusst keine React-Native-Importe: dieses Modul muss unter ts-jest laufen.

export interface JournalTag {
  id: string;
  label: string;
  emoji: string;
  /** Kurze Erklärung, was der Tag meint — vermeidet Fehleingaben. */
  hint: string;
}

/**
 * Die Tags beziehen sich immer auf GESTERN, weil sie morgens erfasst werden und
 * ihre Wirkung auf die Nacht und den Folgetag untersucht wird.
 */
export const JOURNAL_TAGS: readonly JournalTag[] = [
  { id: 'alkohol',          label: 'Alkohol',          emoji: '🍷', hint: 'Mindestens ein alkoholisches Getränk' },
  { id: 'koffein_spaet',    label: 'Koffein spät',     emoji: '☕', hint: 'Kaffee, Tee oder Energy nach 16 Uhr' },
  { id: 'stress',           label: 'Stress',           emoji: '🌀', hint: 'Deutlich belastender Tag' },
  { id: 'krank',            label: 'Krank',            emoji: '🤒', hint: 'Infekt, Fieber oder Halsschmerzen' },
  { id: 'spaetes_essen',    label: 'Spät gegessen',    emoji: '🍽️', hint: 'Grössere Mahlzeit kurz vor dem Schlafen' },
  { id: 'reise',            label: 'Reise',            emoji: '✈️', hint: 'Zeitzonenwechsel oder lange Fahrt' },
  { id: 'wenig_getrunken',  label: 'Wenig getrunken',  emoji: '💧', hint: 'Deutlich unter dem üblichen Wasserkonsum' },
  { id: 'bildschirm_spaet', label: 'Bildschirm spät',  emoji: '📱', hint: 'Handy oder Laptop bis kurz vor dem Einschlafen' },
] as const;

export const JOURNAL_TAG_IDS: readonly string[] = JOURNAL_TAGS.map(t => t.id);

export function journalTagById(id: string): JournalTag | undefined {
  return JOURNAL_TAGS.find(t => t.id === id);
}

export function journalTagLabel(id: string): string {
  return journalTagById(id)?.label ?? id;
}

/**
 * Mindestanzahl Tage je Gruppe, bevor ein Vergleich gezeigt wird. Unter diesen Werten
 * ist der Unterschied zwischen zwei Gruppen reines Rauschen — dann zeigt die UI den
 * Fortschritt ("noch 2 Tage mit Alkohol nötig") statt eines Scheinergebnisses.
 */
export const MIN_DAYS_WITH_TAG = 5;
export const MIN_DAYS_WITHOUT_TAG = 5;

/** Ergebnis eines Tag-Vergleichs. Deltas beziehen sich immer auf den FOLGETAG. */
export interface TagEffect {
  tagId: string;
  daysWith: number;
  daysWithout: number;
  /** true, sobald beide Gruppen die Mindestgrösse erreichen. */
  enoughData: boolean;
  /** Relative Abweichung der HRV in Prozent, null wenn nicht berechenbar. */
  hrvDeltaPct: number | null;
  /** Absolute Abweichung des Ruhepuls in bpm, null wenn nicht berechenbar. */
  restingHRDeltaBpm: number | null;
  /** Absolute Abweichung des Erholungs-Scores in Punkten, null wenn nicht berechenbar. */
  recoveryDeltaPoints: number | null;
}

/** Steht unter jedem Vergleich. Ein Zusammenhang ist kein Beweis. */
export const CORRELATION_DISCLAIMER = 'Zusammenhang, kein Beweis.';
