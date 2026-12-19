// app/(tabs)/index.tsx
// Startseite: drei Ringe, ein Satz, darunter das Nötigste.
// Body Battery und Stress sind hier bewusst nicht mehr vertreten — die Rechenfunktionen
// bleiben in utils/applehealth.ts, weil die Widgets sie verwenden.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import {
  Animated, Dimensions, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { AdviceCard } from '../../components/AdviceCard';
import { BaselineHint } from '../../components/BaselineHint';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { MorningSheet } from '../../components/MorningSheet';
import { ScoreRing } from '../../components/ScoreRing';
import { ScoreSheet } from '../../components/ScoreSheet';
import { radius, space, statusColors, statusForHigher, type } from '../../constants/design';
import { getFullPalette, THEME_MODES, useAppTheme } from '../../constants/ThemeContext';
import {
  calcHRVCoefficientOfVariation, calcSleepDebt, checkEarlyWarningSignal,
  type DayHealth, getDailyTrainingLoads, recalcBodyBattery,
  recoveryBreakdown, sleepScoreBreakdown,
} from '../../utils/applehealth';
import {
  type BaselineResult, compareToBaseline, describeComparison, rollingBaseline,
} from '../../utils/baseline';
import { buildDailyAdvice, type DailyAdvice } from '../../utils/dailyAdvice';
import { buildDaySummary } from '../../utils/daySummary';
import { dayKey } from '../../utils/morningFlow';
import { getMorningEntry, hasMorningEntry } from '../../utils/morningStore';
import { getEffectiveNutritionGoal } from '../../utils/nutritionGoal';
import { type ScoreBreakdown } from '../../utils/scoreBreakdown';
import { loadVsBaseline, type LoadVsBaseline, monotonyFromLoads } from '../../utils/trainingLoad';
import { syncWidgetData } from '../../utils/widgetData';

const W = Dimensions.get('window').width;
const LOAD_WINDOW_DAYS = 28;

function isToday(dateStr?: string | null): boolean {
  if (!dateStr) return false;
  const d = new Date(dateStr);
  return !isNaN(d.getTime()) && d.toDateString() === new Date().toDateString();
}

function formatDate(iso?: string | null): string {
  if (!iso) return '–';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '–';
  return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Gute Nacht';
  if (h < 12) return 'Guten Morgen';
  if (h < 18) return 'Guten Tag';
  return 'Guten Abend';
}

interface HomeData {
  sleepBreakdown: ScoreBreakdown | null;
  recoveryBreakdownResult: ScoreBreakdown | null;
  hrvBaseline: BaselineResult;
  hrvToday: number | null;
  load: LoadVsBaseline;
  morningPending: boolean;
  kcalEaten: number;
  kcalGoal: number;
  lastWorkoutDate: string | null;
  weight: number | null;
  advice: DailyAdvice | null;
}

const EMPTY_DATA: HomeData = {
  sleepBreakdown: null,
  recoveryBreakdownResult: null,
  hrvBaseline: { median: null, count: 0, required: 5, windowDays: 28, ready: false },
  hrvToday: null,
  load: { percent: null, acute7: 0, usual7: null, daysOfHistory: 0, ready: false },
  morningPending: false,
  kcalEaten: 0,
  kcalGoal: 0,
  lastWorkoutDate: null,
  weight: null,
  advice: null,
};

export default function HomeScreen() {
  const { colors, mode, setMode } = useAppTheme();
  const theme = getFullPalette(colors);
  const status = statusColors(colors.isDark);
  const s = styles(theme);

  const [data, setData] = useState<HomeData>(EMPTY_DATA);
  const [profile, setProfile] = useState<any>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [themePicker, setThemePicker] = useState(false);
  const [morningOpen, setMorningOpen] = useState(false);
  const [sheet, setSheet] = useState<'sleep' | 'recovery' | null>(null);

  const fade = useRef(new Animated.Value(0)).current;
  const menuX = useRef(new Animated.Value(W)).current;
  const menuFade = useRef(new Animated.Value(0)).current;

  const loadAll = useCallback(async () => {
    try {
      const today = dayKey(new Date());
      await recalcBodyBattery();

      const [rawSleep, rawHealth, rawProfile, rawNutrition, goal, morningDone, rawWorkouts, rawWeight, rawSleepHistory, morningEntry] =
        await Promise.all([
          AsyncStorage.getItem('lastSleep'),
          AsyncStorage.getItem('stride_health_history'),
          AsyncStorage.getItem('profile'),
          AsyncStorage.getItem(`nutrition_${today}`),
          getEffectiveNutritionGoal(),
          hasMorningEntry(),
          AsyncStorage.getItem('workouts'),
          AsyncStorage.getItem('weightHistory'),
          AsyncStorage.getItem('sleepHistory'),
          getMorningEntry(),
        ]);

      const prof = rawProfile ? JSON.parse(rawProfile) : null;
      setProfile(prof);

      const history: DayHealth[] = rawHealth ? JSON.parse(rawHealth) : [];
      const todayEntry = history.find(h => h.date === today) ?? null;

      // HRV-Baseline über die eigenen letzten Tage — ohne den heutigen Wert, sonst
      // vergleicht man den Tag mit sich selbst.
      const hrvBaseline = rollingBaseline(
        history.filter(h => h.date !== today).map(h => ({ date: h.date, value: h.hrv })),
      );

      const sleep = rawSleep ? JSON.parse(rawSleep) : null;
      const sleepIsToday = isToday(sleep?.date);
      const sleepBreakdown = sleepIsToday
        ? sleepScoreBreakdown({
            schlafMin: sleep.schlafMin ?? Math.round((sleep.schlafStunden ?? 0) * 60),
            tiefZeit: sleep.deep ?? 0,
            remZeit: sleep.rem ?? 0,
            hrv: sleep.hrv ?? null,
            tiefsterPuls: sleep.tiefsterPuls ?? sleep.restingHR ?? null,
            avgPuls: sleep.avgPuls ?? 0,
          })
        : null;

      // Erholung nur zeigen, wenn für heute überhaupt ein Messwert existiert.
      const hasAnyRecoveryInput = !!todayEntry
        && (todayEntry.hrv !== null || todayEntry.restingHR !== null || todayEntry.sleepHours > 0);
      const recoveryResult = hasAnyRecoveryInput && todayEntry
        ? recoveryBreakdown(
            {
              hrv: todayEntry.hrv,
              restingHR: todayEntry.restingHR,
              sleepHours: todayEntry.sleepHours,
              sleepQuality: todayEntry.sleepQuality,
            },
            hrvBaseline.median,
          )
        : null;

      const workouts = rawWorkouts ? JSON.parse(rawWorkouts) : [];
      const age = prof?.age ? Number.parseInt(prof.age, 10) : null;
      const daily = getDailyTrainingLoads(
        workouts,
        history,
        Number.isFinite(age) ? age : null,
        LOAD_WINDOW_DAYS,
      );
      const load = loadVsBaseline(daily.loads);

      const lastWorkoutDate = workouts.length
        ? workouts.reduce(
            (latest: string | null, w: { date: string }) =>
              !latest || new Date(w.date).getTime() > new Date(latest).getTime() ? w.date : latest,
            null as string | null,
          )
        : null;

      const nutriLog = rawNutrition ? JSON.parse(rawNutrition) : null;
      const kcalEaten = Math.round(
        (nutriLog?.entries ?? []).reduce((sum: number, e: any) => sum + (e.macros?.kcal ?? 0), 0),
      );

      const weightHistory = rawWeight ? JSON.parse(rawWeight) : [];
      const weight = weightHistory.length ? weightHistory[weightHistory.length - 1].weight : null;

      // ── Tagesempfehlung ──────────────────────────────────────────────────────
      // Die Schlafschuld mischt bewusst beide Quellen: sleepHours in
      // stride_health_history wird nur beim Apple-Health-Sync gefüllt, manuell
      // geloggter Schlaf landet in sleepHistory (siehe calcSleepDebt).
      const sleepHistory: { date?: string; schlafStunden?: number }[] =
        rawSleepHistory ? JSON.parse(rawSleepHistory) : [];
      const debtEntries = [
        ...history.map(h => ({ date: h.date, hours: h.sleepHours })),
        ...sleepHistory
          .filter(h => typeof h.date === 'string')
          .map(h => ({ date: h.date as string, hours: h.schlafStunden ?? 0 })),
      ];

      const rhrBaseline = rollingBaseline(
        history.filter(h => h.date !== today).map(h => ({ date: h.date, value: h.restingHR })),
      );
      const earlyWarning = todayEntry
        ? checkEarlyWarningSignal(history, {
            hrv: todayEntry.hrv,
            restingHR: todayEntry.restingHR,
            date: todayEntry.date,
          })
        : null;

      const { monotony } = monotonyFromLoads(daily.loads.map(l => l.load));
      const todayKeyPrefix = today;
      const trainedToday = workouts.some(
        (w: { date: string }) => typeof w.date === 'string' && w.date.slice(0, 10) === todayKeyPrefix,
      );

      const advice = buildDailyAdvice({
        recovery: recoveryResult?.score ?? null,
        hrvDeltaPct: compareToBaseline(todayEntry?.hrv ?? null, hrvBaseline).deltaPct,
        hrvBaselineReady: hrvBaseline.ready,
        hrvSkippedToday: morningEntry !== null && morningEntry.hrv === null,
        hrvCvPct: calcHRVCoefficientOfVariation(history, 7),
        restingHRDeltaBpm: compareToBaseline(todayEntry?.restingHR ?? null, rhrBaseline).deltaAbs,
        earlyWarningActive: earlyWarning?.active ?? false,
        sleepDebtHours: calcSleepDebt(debtEntries, 28),
        monotony,
        loadPercent: load.percent,
        yesterdayTags: morningEntry?.tags ?? [],
        trainedToday,
      });

      setData({
        sleepBreakdown,
        recoveryBreakdownResult: recoveryResult,
        hrvBaseline,
        hrvToday: todayEntry?.hrv ?? null,
        load,
        morningPending: !morningDone && sleepIsToday,
        kcalEaten,
        kcalGoal: goal.kcal,
        lastWorkoutDate,
        weight,
        advice,
      });

      syncWidgetData().catch(() => {});
    } catch {
      // Startseite bleibt bedienbar, auch wenn Teile nicht geladen werden konnten.
    }
  }, []);

  useFocusEffect(useCallback(() => {
    loadAll();
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 400, useNativeDriver: true }).start();
  }, [loadAll]));

  function openMenu() {
    setMenuOpen(true);
    Animated.parallel([
      Animated.spring(menuX, { toValue: 0, useNativeDriver: true, tension: 85, friction: 13 }),
      Animated.timing(menuFade, { toValue: 1, duration: 220, useNativeDriver: true }),
    ]).start();
  }
  function closeMenu() {
    Animated.parallel([
      Animated.timing(menuX, { toValue: W, duration: 220, useNativeDriver: true }),
      Animated.timing(menuFade, { toValue: 0, duration: 200, useNativeDriver: true }),
    ]).start(() => setMenuOpen(false));
  }

  const sleepScore = data.sleepBreakdown?.score ?? null;
  const recoveryScore = data.recoveryBreakdownResult?.score ?? null;
  const loadPercent = data.load.percent;

  const summary = buildDaySummary({
    sleepScore,
    recovery: recoveryScore,
    loadPercent,
    morningPending: data.morningPending,
  });

  const hrvComparison = describeComparison('HRV', compareToBaseline(data.hrvToday, data.hrvBaseline));

  // Für keinen der drei Ringe gibt es Daten und es steht auch nichts an — dann ist eine
  // Empfehlung aus dem Nichts heraus wertlos, und der Leerzustand sagt stattdessen,
  // woher die Werte kommen.
  const nothingYet = sleepScore === null && recoveryScore === null
    && loadPercent === null && !data.morningPending;

  // Belastung: 100 % = so viel wie üblich. Abweichungen nach oben UND unten sind
  // erklärungsbedürftig, deshalb ist der mittlere Bereich der grüne.
  const loadColor = loadPercent === null
    ? theme.textTertiary
    : loadPercent >= 130 || loadPercent <= 60
      ? status.mid
      : status.good;

  const name = profile?.name?.split(' ')[0] ?? 'Athlet';
  const initial = name.charAt(0).toUpperCase();

  const menuItems = [
    { label: 'Erscheinungsbild', onPress: () => { closeMenu(); setTimeout(() => setThemePicker(true), 300); } },
    { label: 'Mein Profil', onPress: () => { closeMenu(); router.push('/profile' as any); } },
    { label: 'Athleten-Profil', onPress: () => { closeMenu(); router.push('/athlete-profile' as any); } },
    { label: 'Verlauf', onPress: () => { closeMenu(); router.push('/(tabs)/history' as any); } },
    // "Abzeichen" (app/achievements.tsx) ist bewusst nicht mehr im Menü — der Screen
    // existiert weiter und bleibt per Route erreichbar, gehört aber nicht zur
    // täglichen Nutzung.
    { label: 'Freunde', onPress: () => { closeMenu(); router.push('/friends' as any); } },
    { label: 'Fortschrittsfotos', onPress: () => { closeMenu(); router.push('/progress-photos' as any); } },
    { label: 'Mitteilungen', onPress: () => { closeMenu(); router.push('/notification-settings' as any); } },
  ];

  const rows = [
    {
      key: 'training',
      label: 'Training',
      value: data.lastWorkoutDate ? `zuletzt ${formatDate(data.lastWorkoutDate)}` : 'noch kein Training',
      route: '/training',
    },
    {
      key: 'nutrition',
      label: 'Ernährung',
      value: data.kcalGoal > 0 ? `${data.kcalEaten} / ${data.kcalGoal} kcal` : `${data.kcalEaten} kcal`,
      route: '/nutrition',
    },
    {
      key: 'weight',
      label: 'Gewicht',
      value: data.weight !== null ? `${data.weight} kg` : 'noch kein Eintrag',
      route: '/weight',
    },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.scroll}>
        <Animated.View style={{ opacity: fade }}>

          {/* Kopf */}
          <View style={s.header}>
            <View style={{ flex: 1 }}>
              <Text style={s.caption}>
                {new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
              </Text>
              <Text style={s.greeting}>{greeting()}</Text>
            </View>
            <TouchableOpacity onPress={openMenu} style={s.menuBtn} activeOpacity={0.7}>
              <View style={{ gap: 4, alignItems: 'center' }}>
                <View style={s.menuLine} />
                <View style={[s.menuLine, { width: 11 }]} />
                <View style={s.menuLine} />
              </View>
            </TouchableOpacity>
          </View>

          {/* Drei Ringe */}
          <View style={s.ringRow}>
            <ScoreRing
              value={sleepScore}
              label="Schlaf"
              reason="noch keine Schlafdaten heute"
              color={sleepScore !== null ? statusForHigher(sleepScore, 70, 50, colors.isDark) : theme.textTertiary}
              onPress={sleepScore !== null ? () => setSheet('sleep') : undefined}
            />
            <ScoreRing
              value={recoveryScore}
              label="Erholung"
              reason={data.morningPending ? 'noch kein HRV heute' : 'noch keine Werte heute'}
              color={recoveryScore !== null ? statusForHigher(recoveryScore, 70, 50, colors.isDark) : theme.textTertiary}
              onPress={recoveryScore !== null ? () => setSheet('recovery') : undefined}
            />
            <ScoreRing
              value={loadPercent}
              unit="%"
              label="Belastung"
              reason={data.load.daysOfHistory === 0 ? 'noch keine Trainingsdaten' : 'Baseline wird aufgebaut'}
              color={loadColor}
            />
          </View>

          {/* Ein Satz zum Tag */}
          <Text style={s.summary}>{summary}</Text>

          {hrvComparison && <Text style={s.subline}>{hrvComparison}</Text>}
          {!data.hrvBaseline.ready && (
            <BaselineHint baseline={data.hrvBaseline} label="HRV-Vergleich" style={s.baselineHint} />
          )}

          {/* Morgen-Check */}
          {data.morningPending && (
            <Card onPress={() => setMorningOpen(true)} style={s.block}>
              <View style={s.rowInner}>
                <View style={{ flex: 1 }}>
                  <Text style={s.rowLabel}>Morgen-Check offen</Text>
                  <Text style={s.rowValue}>HRV, Stimmung und Tags — unter 20 Sekunden.</Text>
                </View>
                <Chevron color={theme.textTertiary} />
              </View>
            </Card>
          )}

          {/* Nichts vorhanden: ein Weg nach vorn statt dreier leerer Ringe */}
          {nothingYet && (
            <EmptyState
              title="Noch keine Werte"
              description="Stride liest Schlaf und Ruhepuls aus Apple Health. HRV und Stimmung kommen aus dem Morgen-Check. Beides zusammen ergibt deine Ringe."
              actionLabel="Schlaf eintragen"
              onAction={() => router.push('/sleep' as any)}
              hint="Ab fünf Tagen entsteht deine Baseline — erst dann sind Vergleiche belastbar."
              style={s.block}
            />
          )}

          {/* Tagesempfehlung */}
          {!nothingYet && data.advice && <AdviceCard advice={data.advice} style={s.block} />}

          {/* Kompakte Zeilen */}
          <Card padding="none" style={s.block}>
            {rows.map((row, i) => (
              <TouchableOpacity
                key={row.key}
                onPress={() => router.push(row.route as any)}
                activeOpacity={0.7}
                style={[s.row, i < rows.length - 1 && s.rowDivider]}
              >
                <Text style={s.rowLabel}>{row.label}</Text>
                <Text style={s.rowValue}>{row.value}</Text>
                <Chevron color={theme.textTertiary} />
              </TouchableOpacity>
            ))}
          </Card>

        </Animated.View>
      </ScrollView>

      {/* Seitenmenü */}
      {menuOpen && (
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: menuFade }]}>
          <TouchableOpacity style={StyleSheet.absoluteFill} onPress={closeMenu} activeOpacity={1}>
            <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }} />
          </TouchableOpacity>
          <Animated.View style={[s.menuPanel, { backgroundColor: colors.card, transform: [{ translateX: menuX }] }]}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: space.xxl }}>
              <View style={s.menuHead}>
                <View style={s.avatar}>
                  <Text style={s.avatarText}>{initial}</Text>
                </View>
                <Text style={s.menuName}>{profile?.name ?? 'Athlet'}</Text>
                <Text style={s.menuSub}>{profile?.sport ?? 'Performance Athlete'}</Text>
              </View>
              {menuItems.map(item => (
                <TouchableOpacity key={item.label} onPress={item.onPress} activeOpacity={0.7} style={s.menuItem}>
                  <Text style={s.menuItemText}>{item.label}</Text>
                  <Chevron color={theme.textTertiary} />
                </TouchableOpacity>
              ))}
              <Text style={s.version}>Stride · v1.0</Text>
            </ScrollView>
          </Animated.View>
        </Animated.View>
      )}

      {/* Erscheinungsbild */}
      <Modal visible={themePicker} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setThemePicker(false)}>
        <View style={{ flex: 1, backgroundColor: colors.bg, padding: space.xl }}>
          <View style={s.modalHead}>
            <Text style={s.modalTitle}>Erscheinungsbild</Text>
            <TouchableOpacity onPress={() => setThemePicker(false)}>
              <Text style={s.modalDone}>Fertig</Text>
            </TouchableOpacity>
          </View>
          {THEME_MODES.map(m => (
            <TouchableOpacity
              key={m.mode}
              onPress={() => setMode(m.mode)}
              activeOpacity={0.7}
              style={[s.modeRow, mode === m.mode && { borderColor: colors.accent, borderWidth: 2 }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={s.modeLabel}>{m.label}</Text>
                <Text style={s.modeDesc}>{m.description}</Text>
              </View>
              {mode === m.mode && <Text style={[s.modeCheck, { color: colors.accent }]}>✓</Text>}
            </TouchableOpacity>
          ))}
        </View>
      </Modal>

      <ScoreSheet
        visible={sheet === 'sleep'}
        onClose={() => setSheet(null)}
        title="Schlaf"
        breakdown={data.sleepBreakdown}
      />
      <ScoreSheet
        visible={sheet === 'recovery'}
        onClose={() => setSheet(null)}
        title="Erholung"
        breakdown={data.recoveryBreakdownResult}
        note={hrvComparison}
      />

      <MorningSheet
        visible={morningOpen}
        onClose={() => setMorningOpen(false)}
        onSaved={() => { setMorningOpen(false); loadAll(); }}
      />
    </View>
  );
}

function Chevron({ color }: { color: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
      <Path d="M9 18l6-6-6-6" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

const styles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  scroll: { paddingHorizontal: space.lg, paddingBottom: space.xxl * 4 },

  header: { flexDirection: 'row', alignItems: 'flex-start', paddingTop: space.xxl * 2, marginBottom: space.xxl },
  caption: { ...type.caption, color: theme.textSecondary, marginBottom: space.xs },
  greeting: { ...type.title, color: theme.textPrimary },
  menuBtn: {
    width: 40, height: 40, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.card,
  },
  menuLine: { width: 15, height: 1.5, borderRadius: 1, backgroundColor: theme.textPrimary },

  ringRow: { flexDirection: 'row', gap: space.md, marginBottom: space.xl },

  summary: { ...type.body, color: theme.textPrimary, marginBottom: space.sm },
  subline: { ...type.label, color: theme.textSecondary, marginBottom: space.sm },
  baselineHint: { marginBottom: space.sm },

  block: { marginTop: space.lg },
  rowInner: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.lg },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.borderLight },
  rowLabel: { ...type.body, fontWeight: '600', color: theme.textPrimary, flex: 1 },
  rowValue: { ...type.label, color: theme.textSecondary },

  menuPanel: { position: 'absolute', top: 0, right: 0, bottom: 0, width: '78%' },
  menuHead: {
    paddingHorizontal: space.xl, paddingTop: space.xxl * 2, paddingBottom: space.xl,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.borderLight,
  },
  avatar: {
    width: 48, height: 48, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.cardSecondary, marginBottom: space.md,
  },
  avatarText: { ...type.heading, color: theme.textPrimary },
  menuName: { ...type.heading, color: theme.textPrimary },
  menuSub: { ...type.label, color: theme.textSecondary, marginTop: space.xs },
  menuItem: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: space.xl, paddingVertical: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.borderLight,
  },
  menuItemText: { ...type.body, color: theme.textPrimary, flex: 1 },
  version: { ...type.caption, color: theme.textTertiary, textAlign: 'center', marginTop: space.xxl },

  modalHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.xl, marginTop: space.sm },
  modalTitle: { ...type.title, color: theme.textPrimary },
  modalDone: { ...type.body, fontWeight: '600', color: theme.blue },
  modeRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.md,
    padding: space.lg, borderRadius: radius.card, marginBottom: space.sm,
    backgroundColor: theme.card, borderWidth: 1, borderColor: theme.borderLight,
  },
  modeLabel: { ...type.body, fontWeight: '600', color: theme.textPrimary },
  modeDesc: { ...type.label, color: theme.textSecondary, marginTop: 2 },
  modeCheck: { ...type.body, fontWeight: '700' },
});
