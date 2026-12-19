// app/athlete-profile.tsx
// Athleten-Profil. Auf constants/design.ts und components/Card.tsx umgestellt.
// VO2max bleibt eine rein manuelle Eingabe (direkt oder über den Cooper-Test) — das
// ist die einzige Stelle in der App, an der dieser Wert erfasst wird.
// Laden, Speichern und alle Berechnungen sind unverändert.

import BackButton from '@/components/BackButton';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import {
  Animated, Dimensions, KeyboardAvoidingView, Modal, Platform,
  ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { LineChart } from 'react-native-chart-kit';
import { radius, space, statusColors, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';
import { fetchAndImportHealthData, getLastHealthSync, isHealthKitAvailable } from '../utils/applehealth';
import { calc1RM } from '../utils/oneRepMax';

const screenWidth = Dimensions.get('window').width - 40;
const HEALTH_KEY = 'stride_health_history';
const VO2_KEY = 'vo2maxData';

type Profile = { name: string; age: string; weight: string; targetWeight: string; height: string };
type WeightEntry = { date: string; weight: number; note?: string };
interface DayHealth {
  date: string; hrv: number | null; restingHR: number | null;
  sleepHours: number; sleepQuality: number; recoveryScore: number;
  bodyweight: number | null; notes: string;
}
type Vo2Data = { value: number; source: 'manual' | 'cooper' | 'apple_health'; updatedAt: string };
type PR = { exercise: string; oneRM: number; weight: number; reps: number };

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255, g = (num >> 8) & 255, b = num & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function formatDate(dateString: string) {
  const date = new Date(dateString);
  return `${date.getDate()}.${date.getMonth() + 1}`;
}

/** Einordnung des VO2max. Die Schwellen sind unverändert. */
function vo2Label(v: number, isDark: boolean): { label: string; color: string } {
  const c = statusColors(isDark);
  if (v >= 55) return { label: 'Exzellent', color: c.good };
  if (v >= 45) return { label: 'Gut', color: c.good };
  if (v >= 35) return { label: 'Durchschnitt', color: c.mid };
  return { label: 'Unterdurchschnittlich', color: c.bad };
}

/** Cooper-Test: aus der in 12 Minuten gelaufenen Distanz geschätzter VO2max. */
function cooperVo2max(distanceMeters: number): number {
  return Math.round(((distanceMeters - 504.9) / 44.73) * 10) / 10;
}

const VO2_SOURCE_LABEL: Record<Vo2Data['source'], string> = {
  manual: 'manuell eingetragen',
  cooper: 'aus Cooper-Test berechnet',
  apple_health: 'aus Apple Health',
};

export default function AthleteProfileScreen() {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [weightEntries, setWeightEntries] = useState<WeightEntry[]>([]);
  const [healthHistory, setHealthHistory] = useState<DayHealth[]>([]);
  const [vo2, setVo2] = useState<Vo2Data | null>(null);
  const [totalSessions, setTotalSessions] = useState(0);
  const [prs, setPrs] = useState<PR[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [showVo2Modal, setShowVo2Modal] = useState(false);
  const [vo2Tab, setVo2Tab] = useState<'manual' | 'cooper'>('manual');
  const [vo2Input, setVo2Input] = useState('');
  const [cooperInput, setCooperInput] = useState('');

  const fade = useRef(new Animated.Value(0)).current;

  const load = useCallback(async () => {
    try {
      const [rawProfile, rawWeight, rawHealth, rawWorkouts, rawVo2] = await Promise.all([
        AsyncStorage.getItem('profile'),
        AsyncStorage.getItem('weightHistory'),
        AsyncStorage.getItem(HEALTH_KEY),
        AsyncStorage.getItem('workouts'),
        AsyncStorage.getItem(VO2_KEY),
      ]);

      if (rawProfile) setProfile(JSON.parse(rawProfile));
      if (rawWeight) setWeightEntries(JSON.parse(rawWeight));
      if (rawHealth) setHealthHistory(JSON.parse(rawHealth));
      if (rawVo2) setVo2(JSON.parse(rawVo2));

      if (rawWorkouts) {
        const workouts = JSON.parse(rawWorkouts);
        setTotalSessions(workouts.length);

        const prMap: Record<string, PR> = {};
        workouts.forEach((w: any) => {
          w.exercises?.forEach((ex: any) => {
            ex.sets?.forEach((set: any) => {
              const weight = parseFloat(set.weight || '0'), reps = parseFloat(set.reps || '0');
              if (weight <= 0 || reps <= 0) return;
              const oneRM = calc1RM(weight, reps);
              if (!prMap[ex.name] || oneRM > prMap[ex.name].oneRM) {
                prMap[ex.name] = { exercise: ex.name, oneRM, weight, reps };
              }
            });
          });
        });
        setPrs(Object.values(prMap).sort((a, b) => b.oneRM - a.oneRM).slice(0, 5));
      }

      setLastSync(await getLastHealthSync());
    } catch {
      // Screen bleibt bedienbar, auch wenn Teile fehlen.
    }
    setLoaded(true);
  }, []);

  const syncAppleHealth = useCallback(async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetchAndImportHealthData();
      if (res.success) await load();
      else setSyncError(res.message);
    } finally {
      setSyncing(false);
    }
  }, [load]);

  useFocusEffect(useCallback(() => {
    load();
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 400, useNativeDriver: true }).start();
  }, [load]));

  async function saveVo2Manual() {
    const v = parseFloat(vo2Input);
    if (isNaN(v) || v <= 0 || v > 100) return;
    const data: Vo2Data = { value: Math.round(v * 10) / 10, source: 'manual', updatedAt: new Date().toISOString() };
    setVo2(data);
    await AsyncStorage.setItem(VO2_KEY, JSON.stringify(data));
    setShowVo2Modal(false); setVo2Input('');
  }

  async function saveVo2Cooper() {
    const dist = parseFloat(cooperInput);
    if (isNaN(dist) || dist <= 0 || dist > 10000) return;
    const v = Math.max(0, cooperVo2max(dist));
    const data: Vo2Data = { value: v, source: 'cooper', updatedAt: new Date().toISOString() };
    setVo2(data);
    await AsyncStorage.setItem(VO2_KEY, JSON.stringify(data));
    setShowVo2Modal(false); setCooperInput('');
  }

  // ─── Abgeleitete Werte ──────────────────────────────────────────────────────
  const validHRV = healthHistory.filter(h => h.hrv !== null).map(h => h.hrv as number);
  const avgHRV = validHRV.length ? Math.round(validHRV.reduce((a, b) => a + b, 0) / validHRV.length) : null;
  const validHR = healthHistory.filter(h => h.restingHR !== null).map(h => h.restingHR as number);
  const avgRestingHR = validHR.length ? Math.round(validHR.reduce((a, b) => a + b, 0) / validHR.length) : null;

  const last30Weight = weightEntries.slice(-30);
  const targetWeight = parseFloat(profile?.targetWeight ?? '0');
  const chartData = last30Weight.length >= 2 ? last30Weight.map(e => e.weight) : null;
  const chartLabels = last30Weight.length >= 2 ? last30Weight.map(e => formatDate(e.date)) : [];

  const personal = [
    { label: 'Name', value: profile?.name || '–' },
    { label: 'Alter', value: profile?.age ? `${profile.age} Jahre` : '–' },
    { label: 'Grösse', value: profile?.height ? `${profile.height} cm` : '–' },
    { label: 'Gewicht', value: profile?.weight ? `${profile.weight} kg` : '–' },
  ];

  if (!loaded) {
    return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        <Animated.View style={{ opacity: fade }}>
          <BackButton />

          <View style={s.header}>
            <Text style={s.caption}>Athlet</Text>
            <Text style={s.title}>{profile?.name || 'Athleten-Profil'}</Text>
          </View>

          {/* Persönliche Daten */}
          <Text style={s.sectionLabel}>Persönliche Daten</Text>
          <View style={s.tileGrid}>
            {personal.map(item => (
              <Card key={item.label} padding="sm" style={s.tile}>
                <Text style={s.tileValue}>{item.value}</Text>
                <Text style={s.tileLabel}>{item.label}</Text>
              </Card>
            ))}
          </View>

          {/* Fitness-Werte */}
          <Text style={s.sectionLabel}>Fitness-Werte</Text>
          <Card style={s.card}>
            <View style={s.statRow}>
              <View style={s.stat}>
                <Text style={s.statValue}>{avgRestingHR ?? '–'}</Text>
                <Text style={s.statLabel}>Ø Ruhepuls</Text>
                {avgRestingHR !== null && <Text style={s.statUnit}>bpm</Text>}
              </View>
              <View style={s.statDivider} />
              <View style={s.stat}>
                <Text style={s.statValue}>{avgHRV ?? '–'}</Text>
                <Text style={s.statLabel}>Ø HRV</Text>
                {avgHRV !== null && <Text style={s.statUnit}>ms</Text>}
              </View>
              <View style={s.statDivider} />
              <View style={s.stat}>
                <Text style={s.statValue}>{vo2 ? vo2.value : '–'}</Text>
                <Text style={s.statLabel}>VO2max</Text>
                {vo2 && <Text style={s.statUnit}>ml/kg/min</Text>}
              </View>
            </View>

            {vo2 && (
              <Text style={[s.note, { color: vo2Label(vo2.value, colors.isDark).color }]}>
                {vo2Label(vo2.value, colors.isDark).label} · {VO2_SOURCE_LABEL[vo2.source]}
              </Text>
            )}

            <TouchableOpacity
              onPress={() => { setVo2Tab('manual'); setVo2Input(vo2?.value ? String(vo2.value) : ''); setShowVo2Modal(true); }}
              activeOpacity={0.7}
            >
              <Text style={s.link}>{vo2 ? 'VO2max ändern' : 'VO2max eintragen'}</Text>
            </TouchableOpacity>

            {isHealthKitAvailable() && (
              <TouchableOpacity onPress={syncAppleHealth} disabled={syncing} activeOpacity={0.7}>
                <Text style={s.syncText}>
                  {syncing
                    ? 'Synchronisiere …'
                    : lastSync
                      ? `Apple Health · zuletzt ${new Date(lastSync).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
                      : 'Apple Health jetzt synchronisieren'}
                </Text>
              </TouchableOpacity>
            )}

            {syncError && (
              <View style={s.errorRow}>
                <Text style={s.errorText}>Sync fehlgeschlagen: {syncError}</Text>
                <TouchableOpacity onPress={() => setSyncError(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={s.errorText}>×</Text>
                </TouchableOpacity>
              </View>
            )}
          </Card>

          {/* Gewichtsverlauf */}
          <Text style={s.sectionLabel}>Gewichtsverlauf</Text>
          {chartData ? (
            <Card style={s.card}>
              <LineChart
                data={{
                  labels: chartLabels.filter((_, i) => i % Math.ceil(chartLabels.length / 6) === 0),
                  datasets: [
                    { data: chartData, color: () => theme.blue },
                    ...(targetWeight > 0
                      ? [{ data: chartData.map(() => targetWeight), color: () => theme.textTertiary, strokeDashArray: [5, 5] }]
                      : []),
                  ],
                }}
                width={screenWidth - 32}
                height={180}
                chartConfig={{
                  backgroundColor: 'transparent',
                  backgroundGradientFrom: colors.card,
                  backgroundGradientTo: colors.card,
                  decimalPlaces: 1,
                  color: (opacity = 1) => hexToRgba(theme.blue, opacity),
                  labelColor: () => theme.textSecondary,
                  propsForDots: { r: '3', strokeWidth: '2', stroke: theme.blue, fill: colors.card },
                  propsForBackgroundLines: { stroke: theme.borderLight },
                }}
                bezier
                style={s.chart}
                withInnerLines
                withOuterLines={false}
                fromZero={false}
              />
              {targetWeight > 0 && (
                <View style={s.legend}>
                  <View style={s.legendItem}>
                    <View style={[s.legendDot, { backgroundColor: theme.blue }]} />
                    <Text style={s.legendText}>Gewicht</Text>
                  </View>
                  <View style={s.legendItem}>
                    <View style={[s.legendDot, { backgroundColor: theme.textTertiary }]} />
                    <Text style={s.legendText}>Zielgewicht ({targetWeight} kg)</Text>
                  </View>
                </View>
              )}
            </Card>
          ) : (
            <EmptyState
              title="Noch kein Gewichtsverlauf"
              description="Ab zwei Einträgen zeichnet Stride hier die Kurve. Gewicht trägst du unter Gewicht ein."
              style={s.card}
            />
          )}

          {/* Training */}
          <Text style={s.sectionLabel}>Training</Text>
          <Card padding="none" style={s.card}>
            <View style={s.rowFirst}>
              <Text style={s.rowLabel}>Einheiten insgesamt</Text>
              <Text style={s.rowValue}>{totalSessions > 0 ? `${totalSessions}` : '–'}</Text>
            </View>
            {prs.length > 0 && (
              <>
                <Text style={s.rowSection}>Top-Bestleistungen</Text>
                {prs.map((pr, i, arr) => (
                  <View key={pr.exercise} style={[s.row, i < arr.length - 1 && s.rowDivider]}>
                    <Text style={s.rowLabel} numberOfLines={1}>{pr.exercise}</Text>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={s.rowValue}>{pr.weight} kg × {pr.reps}</Text>
                      <Text style={s.rowSub}>{pr.oneRM} kg 1RM</Text>
                    </View>
                  </View>
                ))}
              </>
            )}
          </Card>

          <View style={{ height: space.xxl * 2 }} />
        </Animated.View>
      </ScrollView>

      {/* VO2max */}
      <Modal visible={showVo2Modal} transparent animationType="slide" onRequestClose={() => setShowVo2Modal(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <View style={s.overlay}>
            <View style={s.sheet}>
              <View style={s.grabber} />

              <View style={s.sheetHead}>
                <View style={{ flex: 1 }}>
                  <Text style={s.caption}>Manuell erfasst</Text>
                  <Text style={s.title}>VO2max</Text>
                </View>
                <TouchableOpacity onPress={() => setShowVo2Modal(false)} style={s.closeBtn} activeOpacity={0.7}>
                  <Text style={s.closeBtnText}>Abbrechen</Text>
                </TouchableOpacity>
              </View>

              <View style={s.tabRow}>
                {([
                  { key: 'manual' as const, label: 'Wert eintragen' },
                  { key: 'cooper' as const, label: 'Cooper-Test' },
                ]).map(tab => (
                  <TouchableOpacity
                    key={tab.key}
                    onPress={() => setVo2Tab(tab.key)}
                    activeOpacity={0.7}
                    style={[s.tab, vo2Tab === tab.key && s.tabActive]}
                  >
                    <Text style={[s.tabText, vo2Tab === tab.key && s.tabTextActive]}>{tab.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {vo2Tab === 'manual' ? (
                <View style={{ gap: space.lg }}>
                  <View>
                    <Text style={s.fieldLabel}>VO2max in ml/kg/min</Text>
                    <TextInput
                      style={s.input}
                      value={vo2Input}
                      onChangeText={setVo2Input}
                      placeholder="z. B. 48"
                      placeholderTextColor={theme.textTertiary}
                      keyboardType="decimal-pad"
                    />
                  </View>
                  <TouchableOpacity onPress={saveVo2Manual} style={s.primaryBtn} activeOpacity={0.85}>
                    <Text style={s.primaryBtnText}>Speichern</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={{ gap: space.lg }}>
                  <Text style={s.hint}>
                    Laufe 12 Minuten lang so weit wie möglich und trage die zurückgelegte Distanz ein.
                    Daraus schätzt Stride deinen VO2max.
                  </Text>
                  <View>
                    <Text style={s.fieldLabel}>Distanz in 12 Minuten, in Metern</Text>
                    <TextInput
                      style={s.input}
                      value={cooperInput}
                      onChangeText={setCooperInput}
                      placeholder="z. B. 2400"
                      placeholderTextColor={theme.textTertiary}
                      keyboardType="numeric"
                    />
                    {!!cooperInput && !isNaN(parseFloat(cooperInput)) && (
                      <Text style={s.preview}>
                        Ergibt rund {Math.max(0, cooperVo2max(parseFloat(cooperInput)))} ml/kg/min
                      </Text>
                    )}
                  </View>
                  <TouchableOpacity onPress={saveVo2Cooper} style={s.primaryBtn} activeOpacity={0.85}>
                    <Text style={s.primaryBtnText}>Speichern</Text>
                  </TouchableOpacity>
                </View>
              )}

              <View style={{ height: space.lg }} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  scroll: { paddingHorizontal: space.lg, paddingBottom: space.xxl * 2 },

  header: { marginBottom: space.xl },
  caption: { ...type.caption, color: theme.textSecondary, marginBottom: space.xs },
  title: { ...type.title, color: theme.textPrimary },

  sectionLabel: { ...type.caption, color: theme.textSecondary, marginBottom: space.sm, marginTop: space.lg },
  card: { marginBottom: space.sm },

  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.sm },
  tile: { flexBasis: '47%', flexGrow: 1 },
  tileValue: { ...type.heading, color: theme.textPrimary },
  tileLabel: { ...type.caption, color: theme.textSecondary, marginTop: space.xs },

  statRow: { flexDirection: 'row', alignItems: 'flex-start' },
  stat: { flex: 1, alignItems: 'center' },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: theme.borderLight },
  statValue: { ...type.heading, color: theme.textPrimary },
  statLabel: { ...type.caption, color: theme.textSecondary, marginTop: space.xs },
  statUnit: { ...type.caption, color: theme.textTertiary },

  note: { ...type.label, fontWeight: '600', marginTop: space.md },
  link: { ...type.label, fontWeight: '600', color: theme.blue, marginTop: space.md },
  syncText: { ...type.caption, color: theme.textSecondary, marginTop: space.md },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.md },
  errorText: { ...type.caption, color: theme.red, flex: 1 },

  chart: { borderRadius: radius.card, marginLeft: -space.lg },
  legend: { flexDirection: 'row', gap: space.lg, marginTop: space.sm, flexWrap: 'wrap' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  legendDot: { width: 8, height: 8, borderRadius: radius.pill },
  legendText: { ...type.caption, color: theme.textSecondary },

  rowFirst: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: space.lg, paddingVertical: space.lg,
  },
  rowSection: {
    ...type.caption, color: theme.textSecondary,
    paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.borderLight,
  },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md,
    paddingHorizontal: space.lg, paddingVertical: space.md,
  },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.borderLight },
  rowLabel: { ...type.body, color: theme.textPrimary, flex: 1 },
  rowValue: { ...type.label, fontWeight: '600', color: theme.textPrimary },
  rowSub: { ...type.caption, color: theme.textTertiary, marginTop: 2 },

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
  sheetHead: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.xl },
  closeBtn: {
    paddingHorizontal: space.md, paddingVertical: space.sm,
    borderRadius: radius.pill, backgroundColor: theme.cardSecondary,
  },
  closeBtnText: { ...type.label, color: theme.textSecondary },

  tabRow: { flexDirection: 'row', gap: space.sm, marginBottom: space.xl },
  tab: {
    flex: 1, paddingVertical: space.sm, borderRadius: radius.pill, alignItems: 'center',
    backgroundColor: theme.cardSecondary,
  },
  tabActive: { backgroundColor: theme.blue },
  tabText: { ...type.caption, fontWeight: '600', color: theme.textSecondary },
  tabTextActive: { color: '#fff' },

  fieldLabel: { ...type.caption, color: theme.textSecondary, marginBottom: space.sm },
  input: {
    backgroundColor: theme.cardSecondary, borderRadius: radius.card,
    paddingHorizontal: space.lg, paddingVertical: space.md,
    ...type.title, color: theme.textPrimary,
  },
  preview: { ...type.label, fontWeight: '600', color: theme.blue, marginTop: space.sm },
  hint: { ...type.label, color: theme.textSecondary },

  primaryBtn: {
    backgroundColor: theme.blue, borderRadius: radius.card,
    padding: space.lg, alignItems: 'center',
  },
  primaryBtnText: { ...type.body, fontWeight: '600', color: '#fff' },
});
