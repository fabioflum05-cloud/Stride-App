import AsyncStorage from '@react-native-async-storage/async-storage';
import { Redirect, Slot, usePathname } from 'expo-router';
import React, { Component, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { MorningSheet } from '../components/MorningSheet';
import { OnboardingContext } from '../constants/OnboardingContext';
import { theme } from '../constants/theme';
import { ThemeProvider } from '../constants/ThemeContext';
import { startHealthAutoSync, syncAllHealthData } from '../utils/applehealth';
import { needsMorningCheck } from '../utils/morningFlow';
import { hasMorningEntry } from '../utils/morningStore';
import { syncWidgetData } from '../utils/widgetData';

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error('Stride render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.errorScreen}>
          <Text style={styles.errorTitle}>Stride konnte nicht geladen werden</Text>
          <Text style={styles.errorSubtitle}>Bitte App neu starten.</Text>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [morningOpen, setMorningOpen] = useState(false);
  /**
   * Hat der Nutzer das Sheet in dieser Sitzung weggewischt? Dann nicht erneut automatisch
   * öffnen — sonst springt es bei jedem Wechsel in den Vordergrund wieder auf. Die Karte
   * "Morgen-Check offen" auf der Startseite bleibt der Weg zurück.
   */
  const morningDismissed = useRef(false);
  const pathname = usePathname();

  /**
   * Prüft nach einem Health-Sync, ob der Morgen-Check fällig ist: Schlafeintrag von heute
   * vorhanden, aber morning_{heute} fehlt noch. Das Sheet darf weggewischt werden — die
   * Startseite zeigt dann die Karte "Morgen-Check offen".
   */
  const checkMorning = useCallback(async () => {
    if (morningDismissed.current) return;
    try {
      const [rawSleep, saved] = await Promise.all([
        AsyncStorage.getItem('lastSleep'),
        hasMorningEntry(),
      ]);
      const lastSleepDate = rawSleep ? (JSON.parse(rawSleep)?.date ?? null) : null;
      if (needsMorningCheck({ lastSleepDate, morningSavedForToday: saved, now: new Date() })) {
        setMorningOpen(true);
      }
    } catch {
      // Kein Auslöser ist besser als ein Absturz beim Start.
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const done = await AsyncStorage.getItem('onboardingDone');
        setNeedsOnboarding(!done);
      } catch {
        setNeedsOnboarding(false);
      } finally {
        setReady(true);
      }
    })();

    (async () => {
      try {
        await startHealthAutoSync();
      } catch {
        // HealthKit not available/authorized — app must work without it
      }
      try {
        await syncWidgetData();
      } catch {
        // widgets are best-effort, never block the app
      }
      await checkMorning();
    })();

    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        (async () => {
          try {
            await syncAllHealthData();
          } catch {}
          try {
            await syncWidgetData();
          } catch {}
          await checkMorning();
        })();
      }
    });

    return () => sub.remove();
  }, [checkMorning]);

  const showMorning = morningOpen && ready && !needsOnboarding;

  return (
    <GestureHandlerRootView style={styles.root}>
      <ErrorBoundary>
        <ThemeProvider>
          <OnboardingContext.Provider value={{ completeOnboarding: () => setNeedsOnboarding(false) }}>
            {!ready ? (
              <View style={styles.root} />
            ) : needsOnboarding && pathname !== '/onboarding' ? (
              <Redirect href="/onboarding" />
            ) : (
              <Slot />
            )}
            <MorningSheet
              visible={showMorning}
              onClose={() => { morningDismissed.current = true; setMorningOpen(false); }}
              onSaved={() => setMorningOpen(false)}
            />
          </OnboardingContext.Provider>
        </ThemeProvider>
      </ErrorBoundary>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.bg },
  errorScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.bg, padding: 24 },
  errorTitle: { color: theme.textPrimary, fontSize: 17, fontWeight: '600', marginBottom: 8, textAlign: 'center' },
  errorSubtitle: { color: theme.textSecondary, fontSize: 14, textAlign: 'center' },
});
