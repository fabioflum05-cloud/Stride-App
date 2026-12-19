// utils/morningStore.ts
// Speicherzugriffe für den Morgen-Check. Getrennt von utils/morningFlow.ts, weil dieses
// Modul AsyncStorage importiert und damit nicht unter ts-jest laufen kann (jest.config.js
// nutzt bewusst kein jest-expo Preset). Dieselbe Trennung wie bei healthkitResolvers.ts
// (rein, getestet) gegenüber applehealth.ts (plattformabhängig).
//
// Bestandsdaten bleiben unangetastet: journal_history und checkinHistory werden hier
// weder gelesen noch geschrieben, nur ergänzt um morning_* .

import AsyncStorage from '@react-native-async-storage/async-storage';
import { dayKey, MorningEntry, morningKey } from './morningFlow';

const HISTORY_KEY = 'morning_history';
const HISTORY_LIMIT = 365;

export async function getMorningEntry(date: Date = new Date()): Promise<MorningEntry | null> {
  try {
    const raw = await AsyncStorage.getItem(morningKey(date));
    return raw ? (JSON.parse(raw) as MorningEntry) : null;
  } catch {
    return null;
  }
}

export async function hasMorningEntry(date: Date = new Date()): Promise<boolean> {
  return (await getMorningEntry(date)) !== null;
}

/**
 * Speichert den Eintrag unter `morning_{YYYY-MM-DD}` und aktualisiert `morning_history`
 * — dasselbe Muster wie journal_history: der Tageseintrag ersetzt einen vorhandenen
 * Eintrag desselben Tages, die Historie bleibt auf ein Jahr begrenzt.
 */
export async function saveMorningEntry(entry: MorningEntry): Promise<void> {
  await AsyncStorage.setItem(morningKey(new Date(`${entry.date}T12:00:00`)), JSON.stringify(entry));

  const raw = await AsyncStorage.getItem(HISTORY_KEY);
  const history: MorningEntry[] = raw ? JSON.parse(raw) : [];
  const updated = [entry, ...history.filter(e => e.date !== entry.date)].slice(0, HISTORY_LIMIT);
  await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
}

export async function getMorningHistory(): Promise<MorningEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as MorningEntry[]) : [];
  } catch {
    return [];
  }
}

/** Tags, die gestern gesetzt waren — Eingabe für die Tagesempfehlung. */
export async function getYesterdayTags(now: Date = new Date()): Promise<string[]> {
  const entry = await getMorningEntry(now);
  return entry?.tags ?? [];
}

export { dayKey };
