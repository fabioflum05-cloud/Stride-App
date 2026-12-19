// constants/design.ts
// Gemeinsames Design-Regelwerk für alle Screens. Vorher definierte jeder Screen
// Abstände, Radien, Schriftgrößen und Farben selbst — es gab u.a. sieben Kartenradien
// und zwanzig Schriftgrößen. Hier gibt es für jede Entscheidung genau eine Antwort.
//
// Verwendung:
//   import { space, radius, type, statusColors } from '../constants/design';
//   <Text style={type.title}>…</Text>
//   <View style={{ gap: space.md }}>…</View>

import { TextStyle } from 'react-native';

/** Abstände. Alles ist ein Vielfaches von 4. Abschnittsabstand ist immer `xl`,
 *  Karten innerhalb eines Abschnitts stehen `md` auseinander. */
export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

/** Nur zwei Radien: Karten/Flächen und runde Elemente (Chips, Buttons, Badges). */
export const radius = {
  card: 16,
  pill: 999,
} as const;

/**
 * Sechs Schriftstufen statt zwanzig Einzelgrößen.
 * Grundsatz: Zahlen sind groß und ruhig, Labels klein und grau.
 * `caption` ersetzt die früheren vier Varianten von Großbuchstaben-Eyebrows —
 * ohne textTransform und ohne letterSpacing.
 */
export const type = {
  display: { fontSize: 40, fontWeight: '700', letterSpacing: -1,   lineHeight: 46 },
  title:   { fontSize: 24, fontWeight: '700', letterSpacing: -0.4, lineHeight: 30 },
  heading: { fontSize: 17, fontWeight: '600', lineHeight: 24 },
  body:    { fontSize: 15, fontWeight: '400', lineHeight: 22 },
  label:   { fontSize: 13, fontWeight: '500', lineHeight: 18 },
  caption: { fontSize: 11, fontWeight: '500', lineHeight: 16 },
} as const satisfies Record<string, TextStyle>;

export interface StatusColors {
  /** Zielbereich erreicht */
  good: string;
  /** Grenzwertig */
  mid: string;
  /** Außerhalb des Zielbereichs */
  bad: string;
  /** Flächige Varianten für Hintergründe hinter Text derselben Statusfarbe */
  goodSoft: string;
  midSoft: string;
  badSoft: string;
}

/**
 * Drei Statusfarben — mehr gibt es nicht. Die früheren sieben Semantikfarben
 * (blau, pink, lila, türkis, orange …) entfallen; alles Interaktive nutzt stattdessen
 * den Theme-Akzent. Hell und Dunkel bekommen unterschiedliche Töne, weil dieselbe
 * Farbe auf hellem und dunklem Grund nicht denselben Kontrast hat.
 */
export function statusColors(isDark: boolean): StatusColors {
  return isDark
    ? {
        good: '#4ADE80', mid: '#FBBF24', bad: '#F87171',
        goodSoft: 'rgba(74,222,128,0.16)',
        midSoft: 'rgba(251,191,36,0.16)',
        badSoft: 'rgba(248,113,113,0.16)',
      }
    : {
        good: '#2E9E4F', mid: '#C97A09', bad: '#C8372D',
        goodSoft: 'rgba(46,158,79,0.10)',
        midSoft: 'rgba(201,122,9,0.10)',
        badSoft: 'rgba(200,55,45,0.10)',
      };
}

/** Wählt gut/mittel/schlecht für einen Wert, bei dem höher besser ist. */
export function statusForHigher(value: number, goodAt: number, midAt: number, isDark: boolean): string {
  const c = statusColors(isDark);
  if (value >= goodAt) return c.good;
  if (value >= midAt) return c.mid;
  return c.bad;
}

/** Wählt gut/mittel/schlecht für einen Wert, bei dem niedriger besser ist (z.B. Ruhepuls). */
export function statusForLower(value: number, goodAt: number, midAt: number, isDark: boolean): string {
  const c = statusColors(isDark);
  if (value <= goodAt) return c.good;
  if (value <= midAt) return c.mid;
  return c.bad;
}
