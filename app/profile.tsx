// app/profile.tsx
// Profil. Auf constants/design.ts und components/Card.tsx umgestellt.
//
// Bewusst entfallen:
//  - Die Streak-Kachel. `setStreak` wurde nie aufgerufen, sie zeigte dauerhaft "—".
//  - Die "Pro Mitglied / Upgrade"-Karte. Es gibt keinen Bezahlvorgang dahinter —
//    ein Button, der nichts tut, ist ein Versprechen ohne Deckung.
//  - Der grüne "online"-Punkt am Avatar. Die App hat keinen Online-Status.
//
// Laden, Speichern und die Berechnungen (BMI, Zielabstand, Fortschritt, 1RM) sind
// unverändert.

import BackButton from '@/components/BackButton';
import { Card } from '@/components/Card';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Animated, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { radius, space, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';
import { calc1RM } from '../utils/oneRepMax';

type Profile = {
  name: string; username: string; age: string; weight: string;
  targetWeight: string; height: string; sport: string; goal: string;
  trainingType: string; trainingDaysPerWeek: string;
};

const GOALS = ['Masse aufbauen', 'Fett verlieren', 'Stärker werden', 'Performance', 'Gesundheit', 'Wettkampf'];
const SPORTS = ['Judo', 'BJJ', 'Boxen', 'MMA', 'Gym', 'Laufen', 'Radfahren', 'Schwimmen', 'Fussball', 'Anderes'];
const TRAINING_TYPES = [
  { key: 'hypertrophie', label: 'Muskelaufbau',          desc: '8–12 Wiederholungen, mittleres Gewicht' },
  { key: 'kraft',        label: 'Maximalkraft',          desc: '3–5 Wiederholungen, schweres Gewicht' },
  { key: 'ausdauer',     label: 'Ausdauer und Kondition', desc: '15–20 Wiederholungen, leichtes Gewicht' },
  { key: 'wettkampf',    label: 'Wettkampfvorbereitung',  desc: 'Sportartspezifisch' },
  { key: 'abnehmen',     label: 'Abnehmen',               desc: 'Kalorien verbrennen' },
];
const DAYS_OPTIONS = ['2', '3', '4', '5', '6'];

export default function ProfileScreen() {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);

  const [profile, setProfile] = useState<Profile>({
    name: '', username: '', age: '', weight: '',
    targetWeight: '', height: '', sport: 'Gym', goal: 'Performance',
    trainingType: '', trainingDaysPerWeek: '3',
  });
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [workoutCount, setWorkoutCount] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  const [prs, setPRs] = useState<{ exercise: string; oneRM: number; weight: number; reps: number }[]>([]);

  const fadeAnim = useRef(new Animated.Value(0)).current;

  useFocusEffect(useCallback(() => {
    load();
    fadeAnim.setValue(0);
    Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();
  }, []));

  async function load() {
    const raw = await AsyncStorage.getItem('profile');
    if (raw) { setProfile({ trainingType: '', trainingDaysPerWeek: '3', ...JSON.parse(raw) }); setSaved(true); }
    else setEditing(true);

    const rawWorkouts = await AsyncStorage.getItem('workouts');
    if (rawWorkouts) {
      const workouts = JSON.parse(rawWorkouts);
      setWorkoutCount(workouts.length);

      const prMap: Record<string, { exercise: string; oneRM: number; weight: number; reps: number }> = {};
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
      setPRs(Object.values(prMap).sort((a, b) => b.oneRM - a.oneRM).slice(0, 3));
    }

    // checkinHistory wird nicht mehr geschrieben; der Bestwert bleibt als Altbestand lesbar.
    const rawCheckinHistory = await AsyncStorage.getItem('checkinHistory');
    if (rawCheckinHistory) {
      const history = JSON.parse(rawCheckinHistory);
      if (history.length > 0) setBestScore(Math.max(0, ...history.map((c: any) => c.score ?? 0)));
    }
  }

  async function handleSave() {
    if (!profile.name.trim()) {
      Alert.alert('Name fehlt', 'Bitte trag deinen Namen ein.');
      return;
    }
    if (!profile.trainingType) {
      Alert.alert('Trainingstyp fehlt', 'Bitte wähle einen Trainingstyp aus — er bestimmt die Satz- und Wiederholungsvorschläge.');
      return;
    }
    await AsyncStorage.setItem('profile', JSON.stringify(profile));
    setSaved(true);
    setEditing(false);
  }

  const bmi = profile.weight && profile.height
    ? (parseFloat(profile.weight) / Math.pow(parseFloat(profile.height) / 100, 2)).toFixed(1)
    : null;
  const weightDiff = profile.weight && profile.targetWeight
    ? (parseFloat(profile.targetWeight) - parseFloat(profile.weight)).toFixed(1)
    : null;
  const progress = profile.weight && profile.targetWeight
    ? Math.min(100, Math.max(0, Math.round((parseFloat(profile.weight) / parseFloat(profile.targetWeight)) * 100)))
    : 0;
  const initial = profile.name.charAt(0).toUpperCase() || '?';
  const trainingTypeInfo = TRAINING_TYPES.find(t => t.key === profile.trainingType);

  const stats = [
    { label: 'Trainings', value: workoutCount > 0 ? `${workoutCount}` : '–' },
    { label: 'Bester Score', value: bestScore > 0 ? `${bestScore}` : '–' },
    { label: 'BMI', value: bmi ?? '–' },
  ];

  const details = [
    { key: 'Sportart', value: profile.sport },
    { key: 'Ziel', value: profile.goal },
    { key: 'Trainingstyp', value: trainingTypeInfo?.label ?? '–' },
    { key: 'Einheiten pro Woche', value: profile.trainingDaysPerWeek ? `${profile.trainingDaysPerWeek}×` : '–' },
    { key: 'Alter', value: profile.age ? `${profile.age} Jahre` : '–' },
    { key: 'Grösse', value: profile.height ? `${profile.height} cm` : '–' },
  ];

  const tags = [
    profile.sport,
    profile.goal,
    trainingTypeInfo?.label,
    profile.age ? `${profile.age} J.` : null,
    profile.height ? `${profile.height} cm` : null,
  ].filter(Boolean) as string[];

  return (
    <ScrollView style={s.container} showsVerticalScrollIndicator={false}>
      <Animated.View style={{ opacity: fadeAnim }}>

        <View style={s.topNav}>
          <BackButton />
          {saved && !editing ? (
            <TouchableOpacity onPress={() => setEditing(true)} activeOpacity={0.7}>
              <Text style={s.topNavAction}>Bearbeiten</Text>
            </TouchableOpacity>
          ) : <View />}
        </View>

        {saved && !editing && (
          <>
            {/* Kopf */}
            <View style={s.hero}>
              <View style={s.avatar}>
                <Text style={s.avatarText}>{initial}</Text>
              </View>
              <Text style={s.heroName}>{profile.name}</Text>
              {profile.username ? <Text style={s.heroUsername}>@{profile.username}</Text> : null}
              <View style={s.tagRow}>
                {tags.map(tag => (
                  <View key={tag} style={s.tag}>
                    <Text style={s.tagText}>{tag}</Text>
                  </View>
                ))}
              </View>
            </View>

            {/* Kennzahlen */}
            <View style={s.statsRow}>
              {stats.map(stat => (
                <Card key={stat.label} padding="sm" style={s.statCard}>
                  <Text style={s.statValue}>{stat.value}</Text>
                  <Text style={s.statLabel}>{stat.label}</Text>
                </Card>
              ))}
            </View>

            {/* Trainingstyp */}
            {trainingTypeInfo && (
              <Card onPress={() => setEditing(true)} style={s.card}>
                <Text style={s.cardCaption}>Trainingstyp</Text>
                <Text style={s.cardTitle}>{trainingTypeInfo.label}</Text>
                <Text style={s.cardBody}>
                  {trainingTypeInfo.desc} · {profile.trainingDaysPerWeek}× pro Woche
                </Text>
              </Card>
            )}

            {/* Gewicht */}
            {profile.weight ? (
              <Card style={s.card}>
                <View style={s.cardHead}>
                  <Text style={s.cardTitle}>Gewicht</Text>
                  <TouchableOpacity onPress={() => router.push('/weight' as any)} activeOpacity={0.7}>
                    <Text style={s.link}>Verlauf</Text>
                  </TouchableOpacity>
                </View>

                <View style={s.weightRow}>
                  <View>
                    <Text style={s.weightValue}>
                      {profile.weight}<Text style={s.weightUnit}> kg</Text>
                    </Text>
                    <Text style={s.cardCaption}>Aktuell</Text>
                  </View>
                  {profile.targetWeight ? (
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={s.weightTarget}>{profile.targetWeight} kg</Text>
                      <Text style={s.cardCaption}>Ziel</Text>
                      {weightDiff ? (
                        <Text style={s.weightDiff}>
                          {parseFloat(weightDiff) > 0 ? '+' : ''}{weightDiff} kg bis zum Ziel
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>

                {profile.targetWeight ? (
                  <View style={s.progressWrap}>
                    <View style={s.progressMeta}>
                      <Text style={s.cardCaption}>Fortschritt</Text>
                      <Text style={s.progressValue}>{progress} %</Text>
                    </View>
                    <View style={s.progressTrack}>
                      <View style={[s.progressFill, { width: `${progress}%` }]} />
                    </View>
                  </View>
                ) : null}
              </Card>
            ) : null}

            {/* Bestleistungen */}
            {prs.length > 0 && (
              <Card padding="none" style={s.card}>
                <View style={[s.cardHead, s.cardHeadInset]}>
                  <Text style={s.cardTitle}>Top-Bestleistungen</Text>
                  <TouchableOpacity onPress={() => router.push('/prs' as any)} activeOpacity={0.7}>
                    <Text style={s.link}>Alle</Text>
                  </TouchableOpacity>
                </View>
                {prs.map((pr, i, arr) => (
                  <View key={pr.exercise} style={[s.row, i < arr.length - 1 && s.rowDivider]}>
                    <Text style={s.rowRank}>{i + 1}</Text>
                    <Text style={s.rowLabel}>{pr.exercise}</Text>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={s.rowValue}>{pr.oneRM} kg</Text>
                      <Text style={s.rowSub}>1RM</Text>
                    </View>
                  </View>
                ))}
              </Card>
            )}

            {/* Details */}
            <Card padding="none" style={s.card}>
              <Text style={[s.cardTitle, s.cardHeadInset]}>Details</Text>
              {details.map((row, i, arr) => (
                <View key={row.key} style={[s.row, i < arr.length - 1 && s.rowDivider]}>
                  <Text style={s.rowLabel}>{row.key}</Text>
                  <Text style={s.rowValue}>{row.value}</Text>
                </View>
              ))}
            </Card>

            {/* Einstellungen */}
            <Card padding="none" style={s.card}>
              <Text style={[s.cardTitle, s.cardHeadInset]}>Einstellungen</Text>
              {[
                { label: 'Mitteilungen', route: '/notification-settings' },
                { label: 'Widget', route: '/widget-settings' },
                { label: 'Freunde', route: '/friends' },
              ].map((row, i, arr) => (
                <TouchableOpacity
                  key={row.route}
                  onPress={() => router.push(row.route as any)}
                  activeOpacity={0.6}
                  style={[s.row, i < arr.length - 1 && s.rowDivider]}
                >
                  <Text style={s.rowLabel}>{row.label}</Text>
                  <Text style={s.link}>Öffnen</Text>
                </TouchableOpacity>
              ))}
            </Card>
          </>
        )}

        {/* Bearbeiten */}
        {editing && (
          <View style={s.form}>
            <Text style={s.formSection}>Persönlich</Text>
            <Card padding="none">
              {[
                { label: 'Name', value: profile.name, setter: (v: string) => setProfile(p => ({ ...p, name: v })), placeholder: 'Dein Name', kb: 'default' as const },
                { label: 'Benutzername', value: profile.username, setter: (v: string) => setProfile(p => ({ ...p, username: v })), placeholder: 'deinname', kb: 'default' as const },
                { label: 'Alter', value: profile.age, setter: (v: string) => setProfile(p => ({ ...p, age: v })), placeholder: '18', kb: 'numeric' as const },
                { label: 'Grösse in cm', value: profile.height, setter: (v: string) => setProfile(p => ({ ...p, height: v })), placeholder: '174', kb: 'numeric' as const },
              ].map((f, i, arr) => (
                <View key={f.label} style={[s.field, i < arr.length - 1 && s.rowDivider]}>
                  <Text style={s.fieldLabel}>{f.label}</Text>
                  <TextInput
                    style={s.fieldInput}
                    placeholder={f.placeholder}
                    placeholderTextColor={theme.textTertiary}
                    value={f.value}
                    onChangeText={f.setter}
                    keyboardType={f.kb}
                  />
                </View>
              ))}
            </Card>

            <Text style={s.formSection}>Körper</Text>
            <Card padding="none">
              {[
                { label: 'Gewicht in kg', value: profile.weight, setter: (v: string) => setProfile(p => ({ ...p, weight: v })), placeholder: '81.0' },
                { label: 'Zielgewicht in kg', value: profile.targetWeight, setter: (v: string) => setProfile(p => ({ ...p, targetWeight: v })), placeholder: '84.0' },
              ].map((f, i, arr) => (
                <View key={f.label} style={[s.field, i < arr.length - 1 && s.rowDivider]}>
                  <Text style={s.fieldLabel}>{f.label}</Text>
                  <TextInput
                    style={s.fieldInput}
                    placeholder={f.placeholder}
                    placeholderTextColor={theme.textTertiary}
                    value={f.value}
                    onChangeText={f.setter}
                    keyboardType="decimal-pad"
                  />
                </View>
              ))}
            </Card>

            <Text style={s.formSection}>Sportart</Text>
            <Card>
              <View style={s.chipGrid}>
                {SPORTS.map(sport => (
                  <TouchableOpacity
                    key={sport}
                    style={[s.chip, profile.sport === sport && s.chipActive]}
                    onPress={() => setProfile(p => ({ ...p, sport }))}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.chipText, profile.sport === sport && s.chipTextActive]}>{sport}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </Card>

            <Text style={s.formSection}>Ziel</Text>
            <Card>
              <View style={s.chipGrid}>
                {GOALS.map(goal => (
                  <TouchableOpacity
                    key={goal}
                    style={[s.chip, profile.goal === goal && s.chipActive]}
                    onPress={() => setProfile(p => ({ ...p, goal }))}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.chipText, profile.goal === goal && s.chipTextActive]}>{goal}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </Card>

            <Text style={s.formSection}>Trainingstyp · erforderlich</Text>
            <View style={{ gap: space.sm }}>
              {TRAINING_TYPES.map(t => {
                const active = profile.trainingType === t.key;
                return (
                  <Card
                    key={t.key}
                    onPress={() => setProfile(p => ({ ...p, trainingType: t.key }))}
                    tone="flat"
                    style={[s.typeCard, active && { borderColor: theme.blue }]}
                  >
                    <View style={s.typeRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.typeLabel, active && { color: theme.blue }]}>{t.label}</Text>
                        <Text style={s.typeDesc}>{t.desc}</Text>
                      </View>
                      <View style={[s.typeCheck, active && { backgroundColor: theme.blue, borderColor: theme.blue }]}>
                        {active && <Text style={s.typeCheckMark}>✓</Text>}
                      </View>
                    </View>
                  </Card>
                );
              })}
            </View>

            <Text style={s.formSection}>Einheiten pro Woche</Text>
            <Card>
              <View style={s.chipGrid}>
                {DAYS_OPTIONS.map(d => (
                  <TouchableOpacity
                    key={d}
                    style={[s.chip, profile.trainingDaysPerWeek === d && s.chipActive]}
                    onPress={() => setProfile(p => ({ ...p, trainingDaysPerWeek: d }))}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.chipText, profile.trainingDaysPerWeek === d && s.chipTextActive]}>{d}×</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </Card>

            <TouchableOpacity style={s.saveBtn} onPress={handleSave} activeOpacity={0.85}>
              <Text style={s.saveBtnText}>Profil speichern</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={{ height: space.xxl * 2 }} />
      </Animated.View>
    </ScrollView>
  );
}

const styles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },

  topNav: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: space.lg,
  },
  topNavAction: { ...type.body, fontWeight: '600', color: theme.blue, paddingTop: space.xxl * 2 },

  hero: { alignItems: 'center', paddingHorizontal: space.xl, paddingBottom: space.xl },
  avatar: {
    width: 72, height: 72, borderRadius: radius.pill,
    backgroundColor: theme.cardSecondary, alignItems: 'center', justifyContent: 'center',
    marginBottom: space.md,
  },
  avatarText: { ...type.title, color: theme.textPrimary },
  heroName: { ...type.title, color: theme.textPrimary },
  heroUsername: { ...type.label, color: theme.textSecondary, marginTop: space.xs },
  tagRow: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap', justifyContent: 'center', marginTop: space.md },
  tag: {
    paddingHorizontal: space.md, paddingVertical: space.xs,
    borderRadius: radius.pill, backgroundColor: theme.cardSecondary,
  },
  tagText: { ...type.caption, color: theme.textSecondary },

  statsRow: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, marginBottom: space.sm },
  statCard: { flex: 1, alignItems: 'center' },
  statValue: { ...type.heading, color: theme.textPrimary },
  statLabel: { ...type.caption, color: theme.textSecondary, marginTop: space.xs, textAlign: 'center' },

  card: { marginHorizontal: space.lg, marginBottom: space.sm },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.md },
  cardHeadInset: { paddingHorizontal: space.lg, paddingTop: space.lg, marginBottom: space.sm },
  cardCaption: { ...type.caption, color: theme.textSecondary },
  cardTitle: { ...type.heading, color: theme.textPrimary },
  cardBody: { ...type.label, color: theme.textSecondary, marginTop: space.xs },
  link: { ...type.label, fontWeight: '600', color: theme.blue },

  weightRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  weightValue: { ...type.display, color: theme.textPrimary },
  weightUnit: { ...type.label, color: theme.textSecondary },
  weightTarget: { ...type.heading, color: theme.textPrimary },
  weightDiff: { ...type.caption, color: theme.textSecondary, marginTop: space.xs },
  progressWrap: { gap: space.sm, marginTop: space.lg },
  progressMeta: { flexDirection: 'row', justifyContent: 'space-between' },
  progressValue: { ...type.caption, fontWeight: '600', color: theme.textPrimary },
  progressTrack: { height: 4, backgroundColor: theme.cardSecondary, borderRadius: radius.pill, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: theme.blue, borderRadius: radius.pill },

  row: {
    flexDirection: 'row', alignItems: 'center', gap: space.md,
    paddingHorizontal: space.lg, paddingVertical: space.md,
  },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.borderLight },
  rowRank: { ...type.caption, color: theme.textTertiary, width: 14 },
  rowLabel: { ...type.body, color: theme.textPrimary, flex: 1 },
  rowValue: { ...type.label, color: theme.textSecondary },
  rowSub: { ...type.caption, color: theme.textTertiary },

  form: { paddingHorizontal: space.lg },
  formSection: { ...type.caption, color: theme.textSecondary, marginTop: space.xl, marginBottom: space.sm },
  field: { paddingHorizontal: space.lg, paddingVertical: space.md },
  fieldLabel: { ...type.caption, color: theme.textSecondary, marginBottom: space.xs },
  fieldInput: { ...type.body, color: theme.textPrimary },

  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: {
    paddingHorizontal: space.md, paddingVertical: space.sm,
    borderRadius: radius.pill, backgroundColor: theme.cardSecondary,
  },
  chipActive: { backgroundColor: theme.blue },
  chipText: { ...type.label, color: theme.textSecondary },
  chipTextActive: { color: '#fff', fontWeight: '600' },

  typeCard: { borderColor: 'transparent' },
  typeRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  typeLabel: { ...type.body, fontWeight: '600', color: theme.textPrimary },
  typeDesc: { ...type.label, color: theme.textSecondary, marginTop: 2 },
  typeCheck: {
    width: 22, height: 22, borderRadius: radius.pill,
    borderWidth: 1, borderColor: theme.border,
    alignItems: 'center', justifyContent: 'center',
  },
  typeCheckMark: { ...type.caption, fontWeight: '700', color: '#fff' },

  saveBtn: {
    backgroundColor: theme.blue, borderRadius: radius.card,
    padding: space.lg, alignItems: 'center', marginTop: space.xl,
  },
  saveBtnText: { ...type.body, fontWeight: '600', color: '#fff' },
});
