// utils/morningFlow.ts
// Reine Logik des Morgen-Checks: Datentyp, Auslöse-Bedingung und der Vorschlag für die
// Erinnerungszeit. Bewusst ohne React-Native-/AsyncStorage-Importe, damit dieses Modul
// unter ts-jest läuft (siehe jest.config.js). Die Speicherzugriffe liegen in
// utils/morningStore.ts, die Oberfläche in components/MorningSheet.tsx.

/** Stimmungsstufen des Morgen-Checks. Ersetzt die drei Einzelskalen des alten Check-ins. */
export const MOOD_LEVELS: readonly { value: number; emoji: string; label: string }[] = [
  { value: 1, emoji: '😞', label: 'Schlecht' },
  { value: 2, emoji: '😕', label: 'Mäßig' },
  { value: 3, emoji: '😐', label: 'Okay' },
  { value: 4, emoji: '🙂', label: 'Gut' },
  { value: 5, emoji: '😄', label: 'Super' },
] as const;

export const DEFAULT_MOOD = 3;

/** Woher der HRV-Wert des Tages stammt. `null` = der Tag hat bewusst keinen HRV. */
export type HrvSource = 'manual' | 'apple_health';

export interface MorningEntry {
  /** Kalendertag im Format YYYY-MM-DD. */
  date: string;
  /**
   * HRV in ms, oder `null` wenn übersprungen. Niemals ein kopierter Vortageswert —
   * ein fehlender Messwert bleibt ein fehlender Messwert.
   */
  hrv: number | null;
  hrvSource: HrvSource | null;
  /** 1 bis 5, siehe MOOD_LEVELS. */
  mood: number;
  /** Tag-IDs aus utils/journalInsights.ts, beziehen sich auf GESTERN. */
  tags: string[];
  note: string;
  savedAt: string;
}

/** Kalendertag-Schlüssel (lokale Zeit, nicht UTC — sonst springt der Tag abends um). */
export function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** AsyncStorage-Schlüssel eines Tages, z.B. `morning_2026-12-19`. */
export function morningKey(date: Date): string {
  return `morning_${dayKey(date)}`;
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate();
}

/**
 * Soll der Morgen-Check angeboten werden?
 * Genau dann, wenn für heute bereits ein Schlafeintrag existiert (es gibt also etwas zu
 * ergänzen) und der Check heute noch nicht gespeichert wurde. Ohne Schlafeintrag würde
 * das Sheet mit einem leeren Kopf aufgehen — dann ist der Hinweis "Schlaf manuell
 * eintragen" auf der Startseite der bessere Weg.
 */
export function needsMorningCheck(params: {
  lastSleepDate: string | null | undefined;
  morningSavedForToday: boolean;
  now: Date;
}): boolean {
  if (params.morningSavedForToday) return false;
  if (!params.lastSleepDate) return false;
  const sleepDate = new Date(params.lastSleepDate);
  if (isNaN(sleepDate.getTime())) return false;
  return isSameDay(sleepDate, params.now);
}

/**
 * Minuten seit Mitternacht für eine Uhrzeit. Aufwachzeiten nach 18:00 werden verworfen:
 * das ist kein Aufwachen, sondern ein falsch zugeordneter Eintrag (dieselbe
 * Plausibilitätsidee wie bei der Einschlafzeit in applehealth.ts).
 */
const IMPLAUSIBLE_WAKE_MINUTE = 18 * 60;

export function wakeMinutesOf(isoWakeTime: string): number | null {
  const d = new Date(isoWakeTime);
  if (isNaN(d.getTime())) return null;
  const minutes = d.getHours() * 60 + d.getMinutes();
  return minutes < IMPLAUSIBLE_WAKE_MINUTE ? minutes : null;
}

/**
 * Median der Aufwachzeiten (in Minuten seit Mitternacht) über die zuletzt gemessenen
 * `limit` Nächte. Median statt Mittelwert, damit eine einzelne verschlafene Nacht den
 * Vorschlag nicht verzieht. `null`, wenn keine brauchbare Aufwachzeit vorliegt.
 */
export function medianWakeMinutes(wakeTimes: readonly string[], limit = 14): number | null {
  const parsed = wakeTimes
    .map(t => ({ at: new Date(t).getTime(), minutes: wakeMinutesOf(t) }))
    .filter((x): x is { at: number; minutes: number } => !isNaN(x.at) && x.minutes !== null)
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map(x => x.minutes)
    .sort((a, b) => a - b);

  if (parsed.length === 0) return null;
  const mid = Math.floor(parsed.length / 2);
  return parsed.length % 2 === 1
    ? parsed[mid]
    : Math.round((parsed[mid - 1] + parsed[mid]) / 2);
}

export interface ReminderTime { hour: number; minute: number }

/**
 * Vorschlag für die Push-Erinnerung: Median-Aufwachzeit der letzten 14 Nächte plus
 * `offsetMinutes`, damit die Mitteilung nach dem Aufstehen kommt und nicht hineinklingelt.
 * `null`, wenn es keine verwertbare Aufwachzeit gibt — dann fragt die App gar nicht erst.
 */
export function suggestReminderTime(
  wakeTimes: readonly string[],
  offsetMinutes = 15,
  limit = 14
): ReminderTime | null {
  const median = medianWakeMinutes(wakeTimes, limit);
  if (median === null) return null;
  const total = ((median + offsetMinutes) % (24 * 60) + 24 * 60) % (24 * 60);
  return { hour: Math.floor(total / 60), minute: total % 60 };
}

export function formatReminderTime(time: ReminderTime): string {
  return `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`;
}

/** Prüft eine HRV-Eingabe. Gibt den Wert zurück oder null, wenn er nicht plausibel ist. */
export function parseHrvInput(raw: string): number | null {
  const trimmed = raw.trim().replace(',', '.');
  if (!trimmed) return null;
  const value = Number.parseFloat(trimmed);
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded <= 0 || rounded > 300) return null;
  return rounded;
}
