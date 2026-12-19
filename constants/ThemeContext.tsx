// constants/ThemeContext.tsx
// Stride kennt genau drei Erscheinungsbild-Modi: Hell, Dunkel und System.
// Früher gab es zehn frei wählbare Farbthemes (Dark Gym, Lila Nacht, Sakura …).
// Die sind bewusst entfallen — wenige Farben, ein ruhiges Bild.

import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';

export type ThemeMode = 'light' | 'dark' | 'system';

export interface ThemePalette {
  name: string;
  accent: string;
  bg: string;
  card: string;
  cardSecondary: string;
  isDark: boolean;
}

// Der Akzent ist in beiden Modi dieselbe warme Kastanien-Farbe, im Dunkelmodus
// aufgehellt, damit sie auf dunklem Grund denselben Kontrast hat.
// bg/card/cardSecondary im Dunkelmodus entsprechen exakt den Werten, die die
// Screens bisher hart kodiert verwendet haben (#0F0E0D / #1C1917 / #242120),
// damit noch nicht migrierte Screens nicht aus dem Bild fallen.
const LIGHT: ThemePalette = {
  name: 'Hell',
  accent: '#7B4A2D',
  bg: '#FAF6F1',
  card: '#FFFFFF',
  cardSecondary: '#F5EFE8',
  isDark: false,
};

const DARK: ThemePalette = {
  name: 'Dunkel',
  accent: '#C98355',
  bg: '#0F0E0D',
  card: '#1C1917',
  cardSecondary: '#242120',
  isDark: true,
};

export const THEME_MODES: { mode: ThemeMode; label: string; description: string }[] = [
  { mode: 'system', label: 'System', description: 'Folgt der iOS-Einstellung' },
  { mode: 'light', label: 'Hell', description: 'Immer heller Hintergrund' },
  { mode: 'dark', label: 'Dunkel', description: 'Immer dunkler Hintergrund' },
];

const MODE_KEY = 'themeMode';
const LEGACY_KEY = 'selectedTheme';

// isDark-Werte der zehn alten Themes, in ihrer damaligen Reihenfolge. Ein Gerät,
// auf dem z.B. "Lila Nacht" (Index 5) gespeichert ist, landet dadurch im Dunkelmodus
// statt auf einem Default zurückzufallen oder einen Fehler auszulösen.
const LEGACY_IS_DARK = [false, true, true, true, false, true, false, true, false, false];

function parseMode(value: string | null): ThemeMode | null {
  return value === 'light' || value === 'dark' || value === 'system' ? value : null;
}

/** Bildet einen alten gespeicherten Theme-Index auf Hell/Dunkel ab. Unbekannte oder
 *  kaputte Werte ergeben 'system' — nie einen Fehler. */
export function legacyThemeToMode(rawIndex: string | null): ThemeMode {
  if (rawIndex === null) return 'system';
  const i = Number.parseInt(rawIndex, 10);
  if (!Number.isInteger(i) || i < 0 || i >= LEGACY_IS_DARK.length) return 'system';
  return LEGACY_IS_DARK[i] ? 'dark' : 'light';
}

interface ThemeContextValue {
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
  colors: ThemePalette;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('system');
  const systemScheme = useColorScheme();

  useEffect(() => {
    (async () => {
      try {
        const stored = parseMode(await AsyncStorage.getItem(MODE_KEY));
        if (stored) {
          setModeState(stored);
          return;
        }
        // Noch kein neuer Wert: einmalig aus dem alten Theme-Index übernehmen.
        const legacy = await AsyncStorage.getItem(LEGACY_KEY);
        const migrated = legacyThemeToMode(legacy);
        setModeState(migrated);
        await AsyncStorage.setItem(MODE_KEY, migrated);
        await AsyncStorage.removeItem(LEGACY_KEY);
      } catch {
        // Speicher nicht lesbar — System-Modus ist ein sicherer Default.
      }
    })();
  }, []);

  async function setMode(m: ThemeMode) {
    setModeState(m);
    try {
      await AsyncStorage.setItem(MODE_KEY, m);
    } catch {
      // Anzeige folgt trotzdem sofort; nur das Merken schlägt fehl.
    }
  }

  const isDark = mode === 'system' ? systemScheme === 'dark' : mode === 'dark';
  const colors = isDark ? DARK : LIGHT;

  return (
    <ThemeContext.Provider value={{ mode, setMode, colors }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useAppTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) return { mode: 'system', setMode: () => {}, colors: LIGHT };
  return ctx;
}

/**
 * Vollständige Farbpalette, abgeleitet aus dem aktiven Modus. blue/blueLight/blueMid
 * sind an den Akzent gekoppelt (Primär-/Aktionsfarbe). Grün/Orange/Rot bleiben feste
 * Semantikfarben für gut/mittel/schlecht — siehe auch constants/design.ts, das dieselben
 * drei Statusfarben führt. Pink/Lila/Türkis existieren nur noch, weil einzelne noch nicht
 * migrierte Screens sie referenzieren; neue Screens verwenden sie nicht mehr.
 */
export function getFullPalette(theme: ThemePalette) {
  const { bg, card, cardSecondary, accent, isDark } = theme;
  return isDark ? {
    bg, card, cardSecondary,
    blue: accent, blueLight: accent + '29', blueMid: accent,
    green: '#4ADE80', greenLight: 'rgba(74,222,128,0.16)',
    orange: '#FBBF24', orangeLight: 'rgba(251,191,36,0.16)',
    red: '#F87171', redLight: 'rgba(248,113,113,0.16)',
    pink: '#F472B6', pinkLight: 'rgba(244,114,182,0.16)',
    purple: '#A78BFA', purpleLight: 'rgba(167,139,250,0.16)',
    teal: '#2DD4BF', tealLight: 'rgba(45,212,191,0.16)',
    textPrimary: '#F5F0EE', textSecondary: 'rgba(245,240,238,0.55)', textTertiary: 'rgba(245,240,238,0.3)',
    border: 'rgba(255,255,255,0.12)', borderLight: 'rgba(255,255,255,0.06)',
    shadow: { shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 2 },
  } : {
    bg, card, cardSecondary,
    blue: accent, blueLight: accent + '1A', blueMid: accent,
    green: '#34C759', greenLight: '#E8F5E9',
    orange: '#FF9500', orangeLight: '#FFF3E0',
    red: '#FF3B30', redLight: '#FFEBEE',
    pink: '#EC4899', pinkLight: '#FCE4EC',
    purple: '#7C3AED', purpleLight: '#F3E8FF',
    teal: '#00BCD4', tealLight: '#E0F7FA',
    textPrimary: '#1A1209', textSecondary: 'rgba(26,18,9,0.55)', textTertiary: 'rgba(26,18,9,0.3)',
    border: 'rgba(0,0,0,0.08)', borderLight: 'rgba(0,0,0,0.04)',
    shadow: { shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  };
}
