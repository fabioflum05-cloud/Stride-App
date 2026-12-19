// app/(tabs)/history.tsx
// Verlauf. Auf constants/design.ts und components/Card.tsx umgestellt:
// ein Kartenstil, eine Schriftskala, Abstände aus `space`.
//
// Farben: Die acht metrikspezifischen Farben (#818CF8, #C084FC, #60A5FA …) sind entfallen.
// Jede Metrik hat ohnehin ihre eigene Karte mit Titel — die Farbe trug keine Information.
// Kurven zeichnen im Theme-Akzent, die drei Statusfarben zeigen nur noch gut/mittel/schlecht
// an den Tageswerten. Datenladen und Berechnungen sind unverändert.

import BackButton from '@/components/BackButton';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import {
  Alert, Animated, LayoutChangeEvent, ScrollView, StyleSheet, Text,
  TouchableOpacity, View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import Svg, { Circle, Line, Polyline, Text as SvgText } from 'react-native-svg';
import { radius, space, statusColors, type } from '../../constants/design';
import { getFullPalette, useAppTheme } from '../../constants/ThemeContext';

// ─── Typen ────────────────────────────────────────────────────────────────────
interface DayData {
  date:         string;
  label:        string; // DD.MM
  perfScore?:   number;
  workoutScore?:number;
  sleepScore?:  number;
  sleepHours?:  number;
  hrv?:         number;
  restingHR?:   number;
  battLevel?:   number;
  workouts?:    number;
  kcal?:        number;
  recovery?:    number;
}

type MetricKey = Exclude<keyof Omit<DayData, 'date' | 'label'>, 'workouts' | 'kcal'>;
type Range = 7 | 14 | 30 | 90;

const METRICS: { key: MetricKey; label: string; unit: string }[] = [
  { key: 'perfScore',    label: 'Performance',  unit: 'Pkt' },
  { key: 'workoutScore', label: 'Training',     unit: 'Pkt' },
  { key: 'sleepScore',   label: 'Sleep Score',  unit: 'Pkt' },
  { key: 'sleepHours',   label: 'Schlafdauer',  unit: 'h'   },
  { key: 'hrv',          label: 'HRV',          unit: 'ms'  },
  { key: 'restingHR',    label: 'Ruhepuls',     unit: 'bpm' },
  { key: 'battLevel',    label: 'Energie',      unit: '%'   },
  { key: 'recovery',     label: 'Erholung',     unit: 'Pkt' },
];

const METRIC_LABEL: Record<MetricKey, string> = METRICS.reduce(
  (acc, m) => ({ ...acc, [m.key]: m.label }),
  {} as Record<MetricKey, string>,
);
const METRIC_UNIT: Record<MetricKey, string> = METRICS.reduce(
  (acc, m) => ({ ...acc, [m.key]: m.unit }),
  {} as Record<MetricKey, string>,
);

// ─── Hilfsfunktionen ──────────────────────────────────────────────────────────
function dateLabel(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()}.${d.getMonth() + 1}`;
}
function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Gut/mittel/schlecht je Metrik. Die Schwellen sind unverändert. */
function metricStatus(key: MetricKey, value: number, isDark: boolean): string {
  const c = statusColors(isDark);
  switch (key) {
    case 'sleepHours':
      return value >= 7 ? c.good : value >= 6 ? c.mid : c.bad;
    case 'sleepScore':
    case 'perfScore':
    case 'workoutScore':
    case 'recovery':
      return value >= 70 ? c.good : value >= 45 ? c.mid : c.bad;
    case 'hrv':
      return value >= 50 ? c.good : value >= 35 ? c.mid : c.bad;
    case 'restingHR':
      return value <= 60 ? c.good : value <= 70 ? c.mid : c.bad;
    case 'battLevel':
      return value >= 65 ? c.good : value >= 35 ? c.mid : c.bad;
    default:
      return c.good;
  }
}

/** Gesamtfarbe für den Tag, basierend auf Performance/Erholung/Schlaf. */
function dayStatus(day: DayData, isDark: boolean, fallback: string): string {
  const score = day.perfScore ?? day.recovery ?? day.sleepScore ?? day.battLevel ?? null;
  if (score == null) return fallback;
  const c = statusColors(isDark);
  return score >= 70 ? c.good : score >= 45 ? c.mid : c.bad;
}

// ─── Diagramm (Finger über die Kurve ziehen zeigt Wert und Datum) ─────────────
function MiniChart({ data, dates, color, cardBg, gridColor, labelColor, unit }: {
  data: (number | null)[];
  dates: string[];
  color: string;
  cardBg: string;
  gridColor: string;
  labelColor: string;
  unit?: string;
}) {
  const H = 90; const PAD_TOP = 10; const PAD_BOTTOM = 10; const PAD_L = 34; const PAD_R = 10;
  const [chartW, setChartW] = useState(0);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const valid = data.filter(v => v !== null) as number[];

  function onLayout(e: LayoutChangeEvent) {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - chartW) > 0.5) setChartW(w);
  }

  if (valid.length < 2) {
    return (
      <View onLayout={onLayout} style={{ height: H, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ ...type.caption, color: labelColor }}>
          Noch zu wenig Daten für eine Kurve
        </Text>
      </View>
    );
  }

  const CW = chartW || 280;
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const range = max - min || 1;
  const plotW = CW - PAD_L - PAD_R;
  const plotH = H - PAD_TOP - PAD_BOTTOM;
  const pts = data.map((v, i) => ({
    x: PAD_L + (data.length > 1 ? (i / (data.length - 1)) * plotW : plotW / 2),
    y: v !== null ? PAD_TOP + (1 - (v - min) / range) * plotH : null,
  }));
  const validPts = pts.filter(p => p.y !== null) as { x: number; y: number }[];
  const poly = validPts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const fmt = (v: number) => Number.isInteger(v) ? `${v}` : v.toFixed(1);

  function nearestIndexForX(x: number): number {
    const clamped = Math.min(Math.max(x, PAD_L), CW - PAD_R);
    let idx = Math.round(((clamped - PAD_L) / (plotW || 1)) * (data.length - 1));
    idx = Math.min(Math.max(idx, 0), data.length - 1);
    if (pts[idx].y === null) {
      let lo = idx, hi = idx, found = -1;
      while (lo >= 0 || hi < data.length) {
        if (lo >= 0 && pts[lo].y !== null) { found = lo; break; }
        if (hi < data.length && pts[hi].y !== null) { found = hi; break; }
        lo--; hi++;
      }
      if (found >= 0) idx = found;
    }
    return idx;
  }

  function updateActive(x: number) { setActiveIdx(nearestIndexForX(x)); }
  function clearActive() { setActiveIdx(null); }

  const pan = Gesture.Pan()
    .activeOffsetX([-5, 5])
    .failOffsetY([-10, 10])
    .onBegin((e) => { runOnJS(updateActive)(e.x); })
    .onUpdate((e) => { runOnJS(updateActive)(e.x); })
    .onFinalize(() => { runOnJS(clearActive)(); });

  const active = activeIdx !== null ? pts[activeIdx] : null;
  const activeValue = activeIdx !== null ? data[activeIdx] : null;
  const activeDate = activeIdx !== null ? dates[activeIdx] : null;

  const tooltipW = 100;
  const tooltipX = active ? Math.min(Math.max(active.x - tooltipW / 2, 0), Math.max(0, CW - tooltipW)) : 0;

  return (
    <GestureDetector gesture={pan}>
      <View onLayout={onLayout} style={{ height: H }}>
        <Svg width={CW} height={H} viewBox={`0 0 ${CW} ${H}`}>
          {[0, 0.5, 1].map(f => (
            <Line key={f} x1={PAD_L} y1={PAD_TOP + plotH * f} x2={CW - PAD_R} y2={PAD_TOP + plotH * f}
              stroke={gridColor} strokeWidth={1} />
          ))}
          <SvgText x={PAD_L - 6} y={PAD_TOP + 4} fontSize={9} fill={labelColor} textAnchor="end">{fmt(max)}</SvgText>
          <SvgText x={PAD_L - 6} y={PAD_TOP + plotH + 4} fontSize={9} fill={labelColor} textAnchor="end">{fmt(min)}</SvgText>
          {validPts.length > 1 && (
            <Polyline points={poly} fill="none" stroke={color} strokeWidth={2.5}
              strokeLinecap="round" strokeLinejoin="round" />
          )}
          {pts.map((p, i) => p.y !== null ? (
            <Circle key={i} cx={p.x} cy={p.y}
              r={i === pts.length - 1 && activeIdx === null ? 5 : 3}
              fill={i === pts.length - 1 && activeIdx === null ? color : cardBg}
              stroke={color} strokeWidth={2}
              opacity={activeIdx !== null && i !== activeIdx ? 0.35 : 1} />
          ) : null)}
          {active && (
            <>
              <Line x1={active.x} y1={PAD_TOP} x2={active.x} y2={PAD_TOP + plotH}
                stroke={color} strokeWidth={1} strokeDasharray="3,3" opacity={0.6} />
              <Circle cx={active.x} cy={active.y!} r={6} fill={color} stroke={cardBg} strokeWidth={2} />
            </>
          )}
        </Svg>
        {active && activeValue !== null && (
          <View pointerEvents="none" style={{
            position: 'absolute', left: tooltipX, top: 0, width: tooltipW,
            backgroundColor: color, borderRadius: radius.card,
            paddingHorizontal: space.sm, paddingVertical: space.xs, alignItems: 'center',
          }}>
            <Text style={{ ...type.label, fontWeight: '600', color: '#fff' }}>
              {Number.isInteger(activeValue) ? activeValue : activeValue.toFixed(1)}{unit ? ` ${unit}` : ''}
            </Text>
            <Text style={{ ...type.caption, color: 'rgba(255,255,255,0.75)' }}>
              {activeDate ? new Date(activeDate).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' }) : ''}
            </Text>
          </View>
        )}
      </View>
    </GestureDetector>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────
export default function HistoryScreen() {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);

  const [days, setDays] = useState<DayData[]>([]);
  const [selected, setSelected] = useState<MetricKey[]>(['perfScore', 'sleepScore', 'hrv']);
  const [range, setRange] = useState<Range>(14);
  const [loaded, setLoaded] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;

  const load = useCallback(async () => {
    const map: Record<string, DayData> = {};

    const ensure = (key: string, iso: string) => {
      if (!map[key]) map[key] = { date: iso, label: dateLabel(iso) };
    };

    // Check-in / Performance — wird nicht mehr geschrieben, Altbestand bleibt lesbar.
    const rc = await AsyncStorage.getItem('checkinHistory');
    if (rc) JSON.parse(rc).forEach((e: any) => {
      const k = dayKey(e.date); ensure(k, e.date);
      map[k].perfScore = e.score;
    });

    // Schlaf
    const rs = await AsyncStorage.getItem('sleepHistory');
    if (rs) JSON.parse(rs).forEach((e: any) => {
      const k = dayKey(e.date); ensure(k, e.date);
      map[k].sleepScore  = e.sleepScore;
      map[k].sleepHours  = e.schlafStunden;
      map[k].hrv         = e.hrv || undefined;
    });

    // Gesundheit
    const rh = await AsyncStorage.getItem('stride_health_history');
    if (rh) JSON.parse(rh).forEach((e: any) => {
      const k = dayKey(e.date); ensure(k, e.date);
      if (e.hrv)           map[k].hrv        = e.hrv;
      if (e.restingHR)     map[k].restingHR  = e.restingHR;
      if (e.sleepHours)    map[k].sleepHours = e.sleepHours;
      if (e.recoveryScore) map[k].recovery   = e.recoveryScore;
    });

    // Energie
    const rb = await AsyncStorage.getItem('batteryHistory');
    if (rb) JSON.parse(rb).forEach((e: any) => {
      const k = dayKey(e.date); ensure(k, e.date);
      map[k].battLevel = e.level;
    });

    // Trainings
    const rw = await AsyncStorage.getItem('workouts');
    if (rw) JSON.parse(rw).forEach((w: any) => {
      const k = dayKey(w.date); ensure(k, w.date);
      map[k].workouts = (map[k].workouts ?? 0) + 1;
    });
    const rwh = await AsyncStorage.getItem('workoutHistory');
    if (rwh) JSON.parse(rwh).forEach((w: any) => {
      const k = dayKey(w.date); ensure(k, w.date);
      map[k].workoutScore = Math.max(map[k].workoutScore ?? 0, w.score ?? 0);
    });

    const sorted = Object.values(map).sort((a, b) =>
      new Date(a.date).getTime() - new Date(b.date).getTime()
    );
    setDays(sorted);
    setLoaded(true);
  }, []);

  useFocusEffect(useCallback(() => {
    load();
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 400, useNativeDriver: true }).start();
  }, [load]));

  function toggleMetric(key: MetricKey) {
    setSelected(prev => prev.includes(key)
      ? prev.length > 1 ? prev.filter(k => k !== key) : prev
      : [...prev, key]
    );
  }

  async function clearHistory() {
    Alert.alert(
      'Verlauf löschen?',
      'Schlaf, Trainings-Scores und Energie-Verlauf werden dauerhaft entfernt. Das lässt sich nicht rückgängig machen.',
      [
        { text: 'Abbrechen', style: 'cancel' },
        {
          text: 'Löschen', style: 'destructive', onPress: async () => {
            await AsyncStorage.multiRemove(['checkinHistory', 'sleepHistory', 'workoutHistory', 'batteryHistory']);
            setDays([]);
          },
        },
      ]);
  }

  const ranged = days.slice(-range);

  // Kennzahlen über den gewählten Zeitraum, nicht über die ganze Historie.
  const rangedAvg = (key: MetricKey, decimals = 0) => {
    const v = ranged.filter(d => d[key]).map(d => d[key] as number);
    if (!v.length) return null;
    const factor = 10 ** decimals;
    return Math.round((v.reduce((a, b) => a + b, 0) / v.length) * factor) / factor;
  };
  const rangedWorkouts = ranged.reduce((sum, d) => sum + (d.workouts ?? 0), 0);
  const rAvgPerf = rangedAvg('perfScore');
  const rAvgSleepScore = rangedAvg('sleepScore');
  const rAvgHRV = rangedAvg('hrv');

  const tiles = [
    { id: 'workouts',   label: 'Trainings',     value: rangedWorkouts > 0 ? `${rangedWorkouts}` : '–' },
    { id: 'perfScore',  label: 'Ø Performance', value: rAvgPerf !== null ? `${rAvgPerf}` : '–' },
    { id: 'sleepScore', label: 'Ø Sleep Score', value: rAvgSleepScore !== null ? `${rAvgSleepScore}` : '–' },
    { id: 'hrv',        label: 'Ø HRV',         value: rAvgHRV !== null ? `${rAvgHRV}` : '–' },
  ];

  if (!loaded) {
    return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.scroll}>
        <Animated.View style={{ opacity: fade }}>

          <BackButton />

          <View style={s.header}>
            <Text style={s.caption}>
              {new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
            </Text>
            <Text style={s.title}>Verlauf</Text>
          </View>

          {days.length === 0 ? (
            <EmptyState
              title="Noch kein Verlauf"
              description="Sobald Schlaf, Morgen-Checks oder Trainings vorliegen, entsteht hier deine Kurve. Ein Tag reicht für den Anfang."
              actionLabel="Zur Startseite"
              onAction={() => router.push('/' as any)}
            />
          ) : (
            <>
              {/* Übersicht */}
              <Text style={s.sectionLabel}>Übersicht · letzte {range} Tage</Text>
              <View style={s.tileRow}>
                {tiles.map(tile => (
                  <Card key={tile.id} padding="sm" style={s.tile}>
                    <Text style={s.tileValue}>{tile.value}</Text>
                    <Text style={s.tileLabel}>{tile.label}</Text>
                  </Card>
                ))}
              </View>

              {/* Zeitraum */}
              <View style={s.rangeRow}>
                {([7, 14, 30, 90] as Range[]).map(r => (
                  <TouchableOpacity
                    key={r}
                    onPress={() => setRange(r)}
                    activeOpacity={0.7}
                    style={[s.rangeBtn, range === r && s.rangeBtnActive]}
                  >
                    <Text style={[s.rangeText, range === r && s.rangeTextActive]}>{r} Tage</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Metriken */}
              <Card style={s.card}>
                <Text style={s.cardTitle}>Metriken</Text>
                <View style={s.chipWrap}>
                  {METRICS.map(m => {
                    const active = selected.includes(m.key);
                    return (
                      <TouchableOpacity
                        key={m.key}
                        onPress={() => toggleMetric(m.key)}
                        activeOpacity={0.7}
                        style={[s.chip, active && s.chipActive]}
                      >
                        <Text style={[s.chipText, active && s.chipTextActive]}>{m.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </Card>

              {/* Je gewählter Metrik ein Diagramm */}
              {selected.map(key => {
                const unit = METRIC_UNIT[key];
                const vals = ranged.map(d => {
                  const v = d[key] as number | undefined;
                  return v !== undefined && v > 0 ? v : null;
                });
                const nonNull = vals.filter(v => v !== null) as number[];
                const avg = nonNull.length ? Math.round(nonNull.reduce((a, b) => a + b) / nonNull.length * 10) / 10 : null;
                const best = nonNull.length ? Math.max(...nonNull) : null;
                const latest = [...vals].reverse().find(v => v !== null) ?? null;

                return (
                  <Card key={key} style={s.card}>
                    <View style={s.metricHead}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.cardTitle}>{METRIC_LABEL[key]}</Text>
                        {latest !== null ? (
                          <View style={s.valueRow}>
                            <Text style={s.metricValue}>{latest}</Text>
                            <Text style={s.metricUnit}>{unit}</Text>
                          </View>
                        ) : (
                          <Text style={s.metricMissing}>Kein Wert im Zeitraum</Text>
                        )}
                      </View>
                      {avg !== null && (
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={s.metricAside}>Ø {avg} {unit}</Text>
                          {best !== null && <Text style={s.metricAsideDim}>Max {best} {unit}</Text>}
                        </View>
                      )}
                    </View>

                    <MiniChart
                      data={vals}
                      dates={ranged.map(d => d.date)}
                      color={theme.blue}
                      cardBg={colors.card}
                      gridColor={theme.borderLight}
                      labelColor={theme.textTertiary}
                      unit={unit}
                    />

                    <View style={s.chartAxis}>
                      <Text style={s.axisText}>{ranged[0]?.label ?? ''}</Text>
                      <Text style={s.axisText}>heute</Text>
                    </View>
                  </Card>
                );
              })}

              {/* Tagesübersicht */}
              {ranged.length > 0 && (
                <>
                  <Text style={s.sectionLabel}>Tagesübersicht</Text>
                  {[...ranged].reverse().map(day => {
                    const statusCol = dayStatus(day, colors.isDark, theme.textTertiary);
                    const weekday = new Date(day.date).toLocaleDateString('de-DE', { weekday: 'short' });
                    const rows: { key: MetricKey; value: number }[] = [
                      ...(day.sleepHours ? [{ key: 'sleepHours' as MetricKey, value: day.sleepHours }] : []),
                      ...(day.hrv ? [{ key: 'hrv' as MetricKey, value: day.hrv }] : []),
                      ...(day.restingHR ? [{ key: 'restingHR' as MetricKey, value: day.restingHR }] : []),
                      ...(day.battLevel ? [{ key: 'battLevel' as MetricKey, value: day.battLevel }] : []),
                      ...(day.recovery ? [{ key: 'recovery' as MetricKey, value: day.recovery }] : []),
                    ];
                    return (
                      <Card key={day.date} style={[s.card, { borderLeftWidth: 3, borderLeftColor: statusCol }]}>
                        <View style={s.dayHead}>
                          <View style={s.valueRow}>
                            <Text style={s.dayWeekday}>{weekday}</Text>
                            <Text style={s.dayDate}>{day.label}</Text>
                          </View>
                          <View style={s.badgeRow}>
                            {day.workoutScore ? (
                              <Text style={s.badgeText}>Training {day.workoutScore}</Text>
                            ) : null}
                            {day.perfScore ? (
                              <Text style={[s.badgeText, { color: statusCol }]}>Score {day.perfScore}</Text>
                            ) : null}
                          </View>
                        </View>

                        {rows.length > 0 || day.workouts ? (
                          <View style={s.dayStats}>
                            {rows.map(({ key, value }) => (
                              <View key={key} style={s.dayStat}>
                                <Text style={[s.dayStatValue, { color: metricStatus(key, value, colors.isDark) }]}>
                                  {key === 'sleepHours' ? value.toFixed(1) : value}
                                  <Text style={s.dayStatUnit}> {METRIC_UNIT[key]}</Text>
                                </Text>
                                <Text style={s.dayStatLabel}>{METRIC_LABEL[key]}</Text>
                              </View>
                            ))}
                            {day.workouts ? (
                              <View style={s.dayStat}>
                                <Text style={s.dayStatValue}>{day.workouts}×</Text>
                                <Text style={s.dayStatLabel}>Training</Text>
                              </View>
                            ) : null}
                          </View>
                        ) : (
                          <Text style={s.dayEmpty}>An diesem Tag wurde nichts erfasst.</Text>
                        )}
                      </Card>
                    );
                  })}
                </>
              )}

              <TouchableOpacity onPress={clearHistory} activeOpacity={0.7} style={s.clearBtn}>
                <Text style={s.clearText}>Verlauf löschen</Text>
              </TouchableOpacity>
            </>
          )}

        </Animated.View>
      </ScrollView>
    </View>
  );
}

const styles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  scroll: { paddingHorizontal: space.lg, paddingBottom: space.xxl * 4 },

  header: { marginBottom: space.xl },
  caption: { ...type.caption, color: theme.textSecondary, marginBottom: space.xs },
  title: { ...type.title, color: theme.textPrimary },

  sectionLabel: { ...type.caption, color: theme.textSecondary, marginBottom: space.sm, marginTop: space.lg },
  card: { marginBottom: space.sm },
  cardTitle: { ...type.heading, color: theme.textPrimary, marginBottom: space.sm },

  tileRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.sm },
  tile: { flexBasis: '22%', flexGrow: 1, alignItems: 'center' },
  tileValue: { ...type.heading, color: theme.textPrimary },
  tileLabel: { ...type.caption, color: theme.textSecondary, marginTop: space.xs, textAlign: 'center' },

  rangeRow: { flexDirection: 'row', gap: space.sm, marginTop: space.md, marginBottom: space.lg },
  rangeBtn: {
    flex: 1, paddingVertical: space.sm, borderRadius: radius.pill, alignItems: 'center',
    backgroundColor: theme.cardSecondary,
  },
  rangeBtnActive: { backgroundColor: theme.blue },
  rangeText: { ...type.caption, fontWeight: '600', color: theme.textSecondary },
  rangeTextActive: { color: '#fff' },

  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: {
    paddingHorizontal: space.md, paddingVertical: space.sm,
    borderRadius: radius.pill, backgroundColor: theme.cardSecondary,
  },
  chipActive: { backgroundColor: theme.blue },
  chipText: { ...type.caption, fontWeight: '600', color: theme.textSecondary },
  chipTextActive: { color: '#fff' },

  metricHead: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.sm },
  valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.xs },
  metricValue: { ...type.title, color: theme.textPrimary },
  metricUnit: { ...type.label, color: theme.textSecondary },
  metricMissing: { ...type.label, color: theme.textTertiary },
  metricAside: { ...type.label, fontWeight: '600', color: theme.textSecondary },
  metricAsideDim: { ...type.caption, color: theme.textTertiary, marginTop: 2 },

  chartAxis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.xs },
  axisText: { ...type.caption, color: theme.textTertiary },

  dayHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.md },
  dayWeekday: { ...type.heading, color: theme.textPrimary },
  dayDate: { ...type.label, color: theme.textSecondary },
  badgeRow: { flexDirection: 'row', gap: space.md },
  badgeText: { ...type.caption, fontWeight: '600', color: theme.textSecondary },

  dayStats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
  dayStat: { minWidth: 72 },
  dayStatValue: { ...type.label, fontWeight: '600', color: theme.textPrimary },
  dayStatUnit: { ...type.caption, color: theme.textTertiary },
  dayStatLabel: { ...type.caption, color: theme.textSecondary, marginTop: 2 },
  dayEmpty: { ...type.label, color: theme.textTertiary },

  clearBtn: { paddingVertical: space.lg, alignItems: 'center', marginTop: space.lg },
  clearText: { ...type.label, fontWeight: '600', color: theme.red },
});
