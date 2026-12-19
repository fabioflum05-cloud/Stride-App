// app/(tabs)/health.tsx
// Gesundheit: Schlaf, Erholung, Herz, Gewicht. Vier Karten statt vorher neun.
//
// Bewusst entfallen:
//  - Der Stress-Score. Er rechnete aus denselben zwei Messwerten (HRV, Ruhepuls) wie die
//    Erholung, nur anders gewichtet und invertiert — zwei Zahlen für dieselbe Aussage.
//    calcStressScore() bleibt in utils/applehealth.ts, weil die Widgets sie verwenden.
//  - Die HRV-Eingabe. HRV wird ausschliesslich im Morgen-Check erfasst.
//
// Jeder Wert hat genau eine Eingabestelle: HRV im Morgen-Check, Schlaf in /sleep oder
// Apple Health, Gewicht in /weight, VO2max im Athleten-Profil. Hier ergänzt man nur,
// was sonst nirgends hingehört: Ruhepuls (wenn Apple Health nichts liefert) und
// Schlafqualität.

import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { ScoreSheet } from '@/components/ScoreSheet';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import {
  Animated, KeyboardAvoidingView, Modal, Platform, ScrollView,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import { radius, space, statusColors, statusForHigher, type } from '../../constants/design';
import { getFullPalette, useAppTheme } from '../../constants/ThemeContext';
import {
  calcHRVCoefficientOfVariation, calcRecovery, checkEarlyWarningSignal,
  fetchAndImportHealthData, getLastHealthSync, isHealthKitAvailable,
  recoveryBreakdown, sleepScoreBreakdown,
} from '../../utils/applehealth';
import { compareToBaseline, describeComparison, rollingBaseline } from '../../utils/baseline';
import { dayKey } from '../../utils/morningFlow';
import { type ScoreBreakdown } from '../../utils/scoreBreakdown';

const HEALTH_KEY = 'stride_health_history';
const SLEEP_KEY = 'lastSleep';
const VO2_KEY = 'vo2maxData';
const WEIGHT_KEY = 'weightHistory';

interface DayHealth {
  date: string;
  hrv: number | null;
  restingHR: number | null;
  sleepHours: number;
  sleepQuality: number;
  recoveryScore: number;
  bodyweight: number | null;
  notes: string;
}

type Vo2Data = { value: number; source: 'manual' | 'cooper' | 'apple_health'; updatedAt: string };

const VO2_SOURCE_LABEL: Record<Vo2Data['source'], string> = {
  manual: 'manuell eingetragen',
  cooper: 'aus Cooper-Test berechnet',
  apple_health: 'aus Apple Health',
};

function isToday(dateStr?: string | null): boolean {
  if (!dateStr) return false;
  const d = new Date(dateStr);
  return !isNaN(d.getTime()) && d.toDateString() === new Date().toDateString();
}

function formatHours(hours: number): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return m > 0 ? `${h} h ${m} min` : `${h} h`;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

// ─── Linien-Diagramm ──────────────────────────────────────────────────────────

function LineChart({ data, color, minVal, maxVal, emptyColor }: {
  data: (number | null)[];
  color: string;
  minVal: number;
  maxVal: number;
  emptyColor: string;
}) {
  const W = 320;
  const H = 56;
  const PAD = 6;

  const points = data.map((v, i) => ({
    x: PAD + (i / Math.max(data.length - 1, 1)) * (W - PAD * 2),
    y: v !== null ? H - PAD - ((v - minVal) / (maxVal - minVal || 1)) * (H - PAD * 2) : null,
  }));
  const valid = points.filter(p => p.y !== null);
  const poly = valid.map(p => `${p.x.toFixed(1)},${(p.y as number).toFixed(1)}`).join(' ');

  return (
    <View style={{ height: H }}>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {[0.5].map(f => (
          <Line key={f} x1={PAD} y1={H * f} x2={W - PAD} y2={H * f} stroke={emptyColor} strokeWidth={1} strokeDasharray="4 4" />
        ))}
        {valid.length > 1 && (
          <Polyline points={poly} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        )}
        {points.map((p, i) =>
          p.y !== null && i === points.length - 1
            ? <Circle key={i} cx={p.x} cy={p.y} r={3.5} fill={color} />
            : null,
        )}
      </Svg>
    </View>
  );
}

// ─── Eingabe-Sheet ────────────────────────────────────────────────────────────

const QUALITY_LABELS = ['Sehr schlecht', 'Schlecht', 'Okay', 'Gut', 'Sehr gut'];

function ValuesSheet({ visible, data, onSave, onClose }: {
  visible: boolean;
  data: DayHealth;
  onSave: (d: DayHealth) => void;
  onClose: () => void;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = sheetStyles(theme);
  const [restingHR, setRestingHR] = useState('');
  const [quality, setQuality] = useState(3);

  React.useEffect(() => {
    if (visible) {
      setRestingHR(data.restingHR !== null ? String(data.restingHR) : '');
      setQuality(data.sleepQuality || 3);
    }
  }, [visible, data]);

  function save() {
    const parsed = Number.parseInt(restingHR, 10);
    const valid = Number.isFinite(parsed) && parsed > 20 && parsed < 200;
    onSave({
      ...data,
      restingHR: restingHR.trim() === '' ? data.restingHR : valid ? parsed : data.restingHR,
      sleepQuality: quality,
    });
    onClose();
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <View style={s.grabber} />

            <View style={s.head}>
              <View style={{ flex: 1 }}>
                <Text style={s.caption}>Heute</Text>
                <Text style={s.title}>Werte ergänzen</Text>
              </View>
              <TouchableOpacity onPress={onClose} style={s.closeBtn} activeOpacity={0.7}>
                <Text style={s.closeBtnText}>Abbrechen</Text>
              </TouchableOpacity>
            </View>

            <View style={s.section}>
              <Text style={s.label}>Ruhepuls in bpm</Text>
              <TextInput
                style={s.input}
                value={restingHR}
                onChangeText={setRestingHR}
                placeholder="z. B. 52"
                placeholderTextColor={theme.textTertiary}
                keyboardType="number-pad"
                maxLength={3}
              />
              <Text style={s.hint}>
                Normalerweise kommt dieser Wert aus Apple Health. Trag ihn nur ein, wenn dort nichts ankommt.
              </Text>
            </View>

            <View style={s.section}>
              <Text style={s.label}>Schlafqualität</Text>
              <View style={s.qualityRow}>
                {[1, 2, 3, 4, 5].map(q => (
                  <TouchableOpacity
                    key={q}
                    onPress={() => setQuality(q)}
                    activeOpacity={0.7}
                    style={[s.qualityBtn, quality === q && s.qualityBtnActive]}
                  >
                    <Text style={[s.qualityNum, quality === q && s.qualityNumActive]}>{q}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={s.hint}>{QUALITY_LABELS[quality - 1]}</Text>
            </View>

            <TouchableOpacity style={s.primaryBtn} onPress={save} activeOpacity={0.85}>
              <Text style={s.primaryBtnText}>Speichern</Text>
            </TouchableOpacity>
            <View style={{ height: space.lg }} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function HealthScreen() {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const status = statusColors(colors.isDark);
  const s = styles(theme);

  const today = dayKey(new Date());
  const [history, setHistory] = useState<DayHealth[]>([]);
  const [sleep, setSleep] = useState<any>(null);
  const [vo2, setVo2] = useState<Vo2Data | null>(null);
  const [weight, setWeight] = useState<number | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [valuesOpen, setValuesOpen] = useState(false);
  const [sheet, setSheet] = useState<'sleep' | 'recovery' | null>(null);
  const [chartMetric, setChartMetric] = useState<'hrv' | 'restingHR'>('hrv');

  const fade = useRef(new Animated.Value(0)).current;

  const load = useCallback(async () => {
    try {
      const [rawHistory, rawSleep, rawVo2, rawWeight, sync] = await Promise.all([
        AsyncStorage.getItem(HEALTH_KEY),
        AsyncStorage.getItem(SLEEP_KEY),
        AsyncStorage.getItem(VO2_KEY),
        AsyncStorage.getItem(WEIGHT_KEY),
        getLastHealthSync(),
      ]);
      setHistory(rawHistory ? JSON.parse(rawHistory) : []);
      setSleep(rawSleep ? JSON.parse(rawSleep) : null);
      setVo2(rawVo2 ? JSON.parse(rawVo2) : null);
      const weights = rawWeight ? JSON.parse(rawWeight) : [];
      setWeight(weights.length ? weights[weights.length - 1].weight : null);
      setLastSync(sync);
    } catch {
      // Screen bleibt bedienbar, auch wenn Teile fehlen.
    }
    setLoaded(true);
  }, []);

  useFocusEffect(useCallback(() => {
    load();
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 350, useNativeDriver: true }).start();
  }, [load]));

  async function sync() {
    setSyncing(true);
    try {
      const res = await fetchAndImportHealthData();
      if (res.success) await load();
    } finally {
      setSyncing(false);
    }
  }

  async function saveValues(updated: DayHealth) {
    const past = history.filter(h => h.date !== today);
    const hrvVals = past.map(h => h.hrv).filter((v): v is number => v !== null);
    const avgHRV = hrvVals.length ? hrvVals.reduce((a, b) => a + b, 0) / hrvVals.length : null;
    const withScore = { ...updated, date: today, recoveryScore: calcRecovery(updated, avgHRV) };
    const next = history.some(h => h.date === today)
      ? history.map(h => (h.date === today ? withScore : h))
      : [withScore, ...history];
    setHistory(next);
    await AsyncStorage.setItem(HEALTH_KEY, JSON.stringify(next));
  }

  // ─── Abgeleitete Werte ──────────────────────────────────────────────────────

  const todayEntry = history.find(h => h.date === today) ?? null;
  const emptyDay: DayHealth = {
    date: today, hrv: null, restingHR: null, sleepHours: 0,
    sleepQuality: 3, recoveryScore: 0, bodyweight: null, notes: '',
  };

  const last14 = [...history].sort((a, b) => a.date.localeCompare(b.date)).slice(-14);
  const past = history.filter(h => h.date !== today);

  const hrvBaseline = rollingBaseline(past.map(h => ({ date: h.date, value: h.hrv })));
  const rhrBaseline = rollingBaseline(past.map(h => ({ date: h.date, value: h.restingHR })));
  const hrvCompare = compareToBaseline(todayEntry?.hrv ?? null, hrvBaseline);
  const rhrCompare = compareToBaseline(todayEntry?.restingHR ?? null, rhrBaseline);

  const avgHRV7 = average(last14.slice(-7).map(d => d.hrv).filter((v): v is number => v !== null));
  const avgRHR7 = average(last14.slice(-7).map(d => d.restingHR).filter((v): v is number => v !== null));
  const hrvCV7 = calcHRVCoefficientOfVariation(history, 7);

  const earlyWarning = todayEntry
    ? checkEarlyWarningSignal(history, {
        hrv: todayEntry.hrv, restingHR: todayEntry.restingHR, date: todayEntry.date,
      })
    : null;

  const sleepIsToday = isToday(sleep?.date);
  const sleepBreakdown: ScoreBreakdown | null = sleepIsToday
    ? sleepScoreBreakdown({
        schlafMin: sleep.schlafMin ?? Math.round((sleep.schlafStunden ?? 0) * 60),
        tiefZeit: sleep.deep ?? 0,
        remZeit: sleep.rem ?? 0,
        hrv: sleep.hrv ?? null,
        tiefsterPuls: sleep.tiefsterPuls ?? sleep.restingHR ?? null,
        avgPuls: sleep.avgPuls ?? 0,
      })
    : null;

  const hasRecoveryInput = !!todayEntry
    && (todayEntry.hrv !== null || todayEntry.restingHR !== null || todayEntry.sleepHours > 0);
  const recovery: ScoreBreakdown | null = hasRecoveryInput && todayEntry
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

  const chartIsHrv = chartMetric === 'hrv';
  const chartData = last14.map(d => (chartIsHrv ? d.hrv : d.restingHR));
  const chartHasData = chartData.some(v => v !== null);

  if (!loaded) {
    return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  }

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
              <Text style={s.title}>Gesundheit</Text>
            </View>
            <TouchableOpacity onPress={() => setValuesOpen(true)} style={s.addBtn} activeOpacity={0.7}>
              <Text style={s.addBtnText}>Ergänzen</Text>
            </TouchableOpacity>
          </View>

          {/* ── Schlaf ── */}
          <Text style={s.sectionLabel}>Schlaf</Text>
          {sleepBreakdown ? (
            <Card onPress={() => setSheet('sleep')} style={s.card}>
              <View style={s.metricHead}>
                <View style={{ flex: 1 }}>
                  <Text style={s.metricValue}>{sleepBreakdown.score}</Text>
                  <Text style={s.metricLabel}>Sleep Score</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={s.metricSide}>{formatHours(sleep.schlafStunden ?? 0)}</Text>
                  <Text style={s.metricLabel}>Dauer</Text>
                </View>
              </View>
              <Text style={s.cardLink}>Warum dieser Wert?</Text>
            </Card>
          ) : (
            <EmptyState
              title="Noch keine Schlafdaten"
              description="Trage deine Uhr in Apple Health ein oder erfasse den Schlaf manuell."
              actionLabel="Schlaf eintragen"
              onAction={() => router.push('/sleep' as any)}
              style={s.card}
            />
          )}

          {/* ── Erholung ── */}
          <Text style={s.sectionLabel}>Erholung</Text>
          {recovery ? (
            <Card onPress={() => setSheet('recovery')} style={s.card}>
              <View style={s.metricHead}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.metricValue, { color: statusForHigher(recovery.score, 70, 50, colors.isDark) }]}>
                    {recovery.score}
                  </Text>
                  <Text style={s.metricLabel}>Erholungs-Score</Text>
                </View>
              </View>

              {last14.some(d => d.recoveryScore > 0) && (
                <View style={s.chartBlock}>
                  <LineChart
                    data={last14.map(d => (d.recoveryScore > 0 ? d.recoveryScore : null))}
                    color={theme.blue}
                    minVal={0}
                    maxVal={100}
                    emptyColor={theme.borderLight}
                  />
                  <View style={s.chartAxis}>
                    <Text style={s.axisText}>vor 14 Tagen</Text>
                    <Text style={s.axisText}>heute</Text>
                  </View>
                </View>
              )}

              <Text style={s.cardLink}>Warum dieser Wert?</Text>
            </Card>
          ) : (
            <EmptyState
              title="Noch keine Erholung berechenbar"
              description="Dafür braucht Stride mindestens einen Messwert von heute: HRV aus dem Morgen-Check, Ruhepuls aus Apple Health oder eine erfasste Nacht."
              style={s.card}
            />
          )}

          {earlyWarning?.active && (
            <Card tone="flat" style={[s.card, { borderColor: status.mid }]}>
              <Text style={s.warnTitle}>HRV niedriger und Ruhepuls höher als dein Schnitt</Text>
              <Text style={s.warnText}>
                Ein Hinweis, dass dein Körper heute mehr Erholung brauchen könnte. Das ist ein
                statistisches Muster aus deinen eigenen letzten sieben Tagen — keine Diagnose.
              </Text>
              {(earlyWarning.hrvDeltaPct !== null || earlyWarning.rhrDeltaBpm !== null) && (
                <Text style={[s.warnValue, { color: status.mid }]}>
                  {earlyWarning.hrvDeltaPct !== null ? `HRV ${earlyWarning.hrvDeltaPct} %` : ''}
                  {earlyWarning.hrvDeltaPct !== null && earlyWarning.rhrDeltaBpm !== null ? '  ·  ' : ''}
                  {earlyWarning.rhrDeltaBpm !== null ? `Ruhepuls +${earlyWarning.rhrDeltaBpm} bpm` : ''}
                </Text>
              )}
            </Card>
          )}

          {/* ── Herz ── */}
          <Text style={s.sectionLabel}>Herz</Text>
          <Card style={s.card}>
            <View style={s.statRow}>
              <View style={s.stat}>
                <Text style={s.statValue}>
                  {todayEntry?.restingHR ?? '–'}
                  {todayEntry?.restingHR ? <Text style={s.statUnit}> bpm</Text> : null}
                </Text>
                <Text style={s.statLabel}>Ruhepuls</Text>
                {avgRHR7 !== null && <Text style={s.statSub}>Ø 7 Tage: {avgRHR7}</Text>}
              </View>
              <View style={s.statDivider} />
              <View style={s.stat}>
                <Text style={s.statValue}>
                  {todayEntry?.hrv ?? '–'}
                  {todayEntry?.hrv ? <Text style={s.statUnit}> ms</Text> : null}
                </Text>
                <Text style={s.statLabel}>HRV</Text>
                {avgHRV7 !== null && <Text style={s.statSub}>Ø 7 Tage: {avgHRV7}</Text>}
              </View>
              <View style={s.statDivider} />
              <View style={s.stat}>
                <Text style={s.statValue}>
                  {vo2 ? vo2.value : '–'}
                </Text>
                <Text style={s.statLabel}>VO2max</Text>
                {vo2 && <Text style={s.statSub}>{VO2_SOURCE_LABEL[vo2.source]}</Text>}
              </View>
            </View>

            {/* Vergleiche gegen die eigene Baseline */}
            {describeComparison('HRV', hrvCompare) && (
              <Text style={s.compare}>{describeComparison('HRV', hrvCompare)}</Text>
            )}
            {describeComparison('Ruhepuls', rhrCompare) && (
              <Text style={s.compare}>{describeComparison('Ruhepuls', rhrCompare)}</Text>
            )}
            {hrvCV7 !== null && (
              <Text style={s.compare}>HRV-Schwankung über 7 Tage: {hrvCV7} %</Text>
            )}

            {/* Verlauf */}
            {chartHasData ? (
              <View style={s.chartBlock}>
                <View style={s.toggleRow}>
                  {([
                    { key: 'hrv' as const, label: 'HRV' },
                    { key: 'restingHR' as const, label: 'Ruhepuls' },
                  ]).map(opt => (
                    <TouchableOpacity
                      key={opt.key}
                      onPress={() => setChartMetric(opt.key)}
                      activeOpacity={0.7}
                      style={[s.toggle, chartMetric === opt.key && s.toggleActive]}
                    >
                      <Text style={[s.toggleText, chartMetric === opt.key && s.toggleTextActive]}>
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <LineChart
                  data={chartData}
                  color={chartIsHrv ? status.good : theme.blue}
                  minVal={chartIsHrv ? 20 : 35}
                  maxVal={chartIsHrv ? 110 : 85}
                  emptyColor={theme.borderLight}
                />
                <View style={s.chartAxis}>
                  <Text style={s.axisText}>vor 14 Tagen</Text>
                  <Text style={s.axisText}>heute</Text>
                </View>
              </View>
            ) : (
              <Text style={s.compare}>
                Für einen Verlauf fehlen noch Messwerte. HRV trägst du im Morgen-Check ein,
                der Ruhepuls kommt aus Apple Health.
              </Text>
            )}

            {!vo2 && (
              <TouchableOpacity onPress={() => router.push('/athlete-profile' as any)} activeOpacity={0.7}>
                <Text style={s.cardLink}>VO2max im Athleten-Profil eintragen</Text>
              </TouchableOpacity>
            )}
          </Card>

          {/* ── Gewicht ── */}
          <Text style={s.sectionLabel}>Gewicht</Text>
          <Card onPress={() => router.push('/weight' as any)} style={s.card}>
            <View style={s.rowInner}>
              <View style={{ flex: 1 }}>
                <Text style={s.rowLabel}>
                  {weight !== null ? `${weight} kg` : 'Noch kein Eintrag'}
                </Text>
                <Text style={s.rowValue}>
                  {weight !== null ? 'Zuletzt erfasst' : 'Morgens nüchtern wiegen, vor dem Frühstück'}
                </Text>
              </View>
              <Text style={s.cardLinkInline}>Öffnen</Text>
            </View>
          </Card>

          {/* ── Apple Health ── */}
          <TouchableOpacity
            onPress={sync}
            disabled={syncing || !isHealthKitAvailable()}
            activeOpacity={0.7}
            style={s.syncRow}
          >
            <Text style={s.syncText}>
              {!isHealthKitAvailable()
                ? 'Apple Health ist auf diesem Gerät nicht verfügbar'
                : syncing
                  ? 'Synchronisiere …'
                  : lastSync
                    ? `Apple Health · zuletzt ${new Date(lastSync).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
                    : 'Apple Health jetzt synchronisieren'}
            </Text>
          </TouchableOpacity>

        </Animated.View>
      </ScrollView>

      <ValuesSheet
        visible={valuesOpen}
        data={todayEntry ?? emptyDay}
        onSave={saveValues}
        onClose={() => setValuesOpen(false)}
      />

      <ScoreSheet
        visible={sheet === 'sleep'}
        onClose={() => setSheet(null)}
        title="Schlaf"
        breakdown={sleepBreakdown}
      />
      <ScoreSheet
        visible={sheet === 'recovery'}
        onClose={() => setSheet(null)}
        title="Erholung"
        breakdown={recovery}
        note={describeComparison('HRV', hrvCompare)}
      />
    </View>
  );
}

const styles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  scroll: { paddingHorizontal: space.lg, paddingBottom: space.xxl * 4 },

  header: { flexDirection: 'row', alignItems: 'flex-start', paddingTop: space.xxl * 2, marginBottom: space.xl },
  caption: { ...type.caption, color: theme.textSecondary, marginBottom: space.xs },
  title: { ...type.title, color: theme.textPrimary },
  addBtn: {
    backgroundColor: theme.cardSecondary, borderRadius: radius.pill,
    paddingHorizontal: space.lg, paddingVertical: space.sm,
  },
  addBtnText: { ...type.label, fontWeight: '600', color: theme.textPrimary },

  sectionLabel: { ...type.caption, color: theme.textSecondary, marginBottom: space.sm, marginTop: space.lg },
  card: { marginBottom: space.sm },

  metricHead: { flexDirection: 'row', alignItems: 'flex-start' },
  metricValue: { ...type.display, color: theme.textPrimary },
  metricSide: { ...type.heading, color: theme.textPrimary },
  metricLabel: { ...type.caption, color: theme.textSecondary },

  cardLink: { ...type.label, fontWeight: '600', color: theme.blue, marginTop: space.md },
  cardLinkInline: { ...type.label, fontWeight: '600', color: theme.blue },

  statRow: { flexDirection: 'row', alignItems: 'flex-start' },
  stat: { flex: 1, alignItems: 'center' },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: theme.borderLight },
  statValue: { ...type.heading, color: theme.textPrimary },
  statUnit: { ...type.caption, color: theme.textSecondary },
  statLabel: { ...type.caption, color: theme.textSecondary, marginTop: space.xs },
  statSub: { ...type.caption, color: theme.textTertiary, marginTop: 2, textAlign: 'center' },

  compare: { ...type.label, color: theme.textSecondary, marginTop: space.md },

  chartBlock: { marginTop: space.lg },
  chartAxis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.xs },
  axisText: { ...type.caption, color: theme.textTertiary },

  toggleRow: { flexDirection: 'row', gap: space.sm, marginBottom: space.md },
  toggle: {
    paddingHorizontal: space.md, paddingVertical: space.xs,
    borderRadius: radius.pill, backgroundColor: theme.cardSecondary,
  },
  toggleActive: { backgroundColor: theme.blue },
  toggleText: { ...type.caption, fontWeight: '600', color: theme.textSecondary },
  toggleTextActive: { color: '#fff' },

  warnTitle: { ...type.label, fontWeight: '600', color: theme.textPrimary, marginBottom: space.xs },
  warnText: { ...type.label, color: theme.textSecondary },
  warnValue: { ...type.label, fontWeight: '600', marginTop: space.sm },

  rowInner: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  rowLabel: { ...type.body, fontWeight: '600', color: theme.textPrimary },
  rowValue: { ...type.label, color: theme.textSecondary, marginTop: 2 },

  syncRow: { paddingVertical: space.lg, alignItems: 'center' },
  syncText: { ...type.caption, color: theme.textSecondary },
});

const sheetStyles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: theme.card,
    borderTopLeftRadius: space.xl, borderTopRightRadius: space.xl,
    paddingHorizontal: space.xl, paddingTop: space.md, paddingBottom: space.xl,
  },
  grabber: {
    width: 36, height: 4, borderRadius: radius.pill, alignSelf: 'center',
    backgroundColor: theme.border, marginBottom: space.lg,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.xl },
  caption: { ...type.caption, color: theme.textSecondary, marginBottom: space.xs },
  title: { ...type.title, color: theme.textPrimary },
  closeBtn: {
    paddingHorizontal: space.md, paddingVertical: space.sm,
    borderRadius: radius.pill, backgroundColor: theme.cardSecondary,
  },
  closeBtnText: { ...type.label, color: theme.textSecondary },

  section: { marginBottom: space.xl },
  label: { ...type.label, fontWeight: '600', color: theme.textPrimary, marginBottom: space.sm },
  hint: { ...type.caption, color: theme.textSecondary, marginTop: space.sm },
  input: {
    backgroundColor: theme.cardSecondary, borderRadius: radius.card,
    paddingHorizontal: space.lg, paddingVertical: space.md,
    ...type.title, color: theme.textPrimary,
  },

  qualityRow: { flexDirection: 'row', gap: space.sm },
  qualityBtn: {
    flex: 1, alignItems: 'center', paddingVertical: space.md,
    borderRadius: radius.card, backgroundColor: theme.cardSecondary,
    borderWidth: 1, borderColor: 'transparent',
  },
  qualityBtnActive: { borderColor: theme.blue, backgroundColor: theme.blueLight },
  qualityNum: { ...type.body, fontWeight: '600', color: theme.textSecondary },
  qualityNumActive: { color: theme.blue },

  primaryBtn: {
    backgroundColor: theme.blue, borderRadius: radius.card,
    padding: space.lg, alignItems: 'center',
  },
  primaryBtnText: { ...type.body, fontWeight: '600', color: '#fff' },
});
