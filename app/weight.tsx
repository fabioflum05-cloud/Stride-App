// app/weight.tsx
// Beispiel-Screen für das Design-Regelwerk: alle Abstände, Radien und Schriftgrößen
// kommen aus constants/design.ts, alle Flächen aus components/Card.tsx.

import BackButton from '@/components/BackButton';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  Alert, Animated, Dimensions, KeyboardAvoidingView, Modal, Platform,
  ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { LineChart } from 'react-native-chart-kit';
import { radius, space, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';

const screenWidth = Dimensions.get('window').width - 40;

type WeightEntry = { date: string; weight: number; note?: string };
type Profile = { weight: string; targetWeight: string; name: string };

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

function isToday(dateString: string) {
  const date = new Date(dateString);
  const today = new Date();
  return date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();
}

export default function WeightScreen() {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const styles = getStyles(theme);
  const [entries, setEntries] = useState<WeightEntry[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [weightInput, setWeightInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [todayLogged, setTodayLogged] = useState(false);

  const fadeAnim = useRef(new Animated.Value(0)).current;

  useFocusEffect(
    useCallback(() => {
      load();
      fadeAnim.setValue(0);
      Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();
    }, [])
  );

  async function load() {
    const rawEntries = await AsyncStorage.getItem('weightHistory');
    const rawProfile = await AsyncStorage.getItem('profile');
    if (rawEntries) {
      const e: WeightEntry[] = JSON.parse(rawEntries);
      setEntries(e);
      setTodayLogged(e.some(entry => isToday(entry.date)));
    }
    if (rawProfile) setProfile(JSON.parse(rawProfile));
  }

  async function saveWeight() {
    const w = parseFloat(weightInput);
    if (isNaN(w) || w < 30 || w > 300) {
      Alert.alert('Ungültiger Wert', 'Bitte ein Gewicht zwischen 30 und 300 kg eingeben.');
      return;
    }
    const entry: WeightEntry = { date: new Date().toISOString(), weight: w, note: noteInput.trim() || undefined };
    const filtered = entries.filter(e => !isToday(e.date));
    const updated = [...filtered, entry].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    setEntries(updated);
    setTodayLogged(true);
    await AsyncStorage.setItem('weightHistory', JSON.stringify(updated));
    if (profile) {
      const updatedProfile = { ...profile, weight: String(w) };
      setProfile(updatedProfile);
      await AsyncStorage.setItem('profile', JSON.stringify(updatedProfile));
    }
    setWeightInput(''); setNoteInput(''); setShowModal(false);
  }

  async function deleteEntry(index: number) {
    Alert.alert('Eintrag löschen?', 'Der Eintrag wird dauerhaft entfernt.', [
      { text: 'Abbrechen', style: 'cancel' },
      {
        text: 'Löschen', style: 'destructive', onPress: async () => {
          const updated = entries.filter((_, i) => i !== index);
          setEntries(updated);
          await AsyncStorage.setItem('weightHistory', JSON.stringify(updated));
          setTodayLogged(updated.some(e => isToday(e.date)));
        },
      },
    ]);
  }

  const last30 = entries.slice(-30);
  const currentWeight = entries.length > 0 ? entries[entries.length - 1].weight : parseFloat(profile?.weight ?? '0');
  const targetWeight = parseFloat(profile?.targetWeight ?? '0');
  const diff = targetWeight > 0 ? (targetWeight - currentWeight).toFixed(1) : null;
  const trend = entries.length >= 2
    ? (entries[entries.length - 1].weight - entries[entries.length - 2].weight).toFixed(1)
    : null;

  const chartData = last30.length >= 2 ? last30.map(e => e.weight) : [currentWeight || 70, currentWeight || 70];
  const chartLabels = last30.length >= 2 ? last30.map(e => formatDate(e.date)) : ['', ''];

  // Differenz und Trend bleiben bewusst neutral eingefärbt: ob zunehmen oder abnehmen
  // "gut" ist, hängt vom Ziel ab (Aufbau vs. Wettkampfgewicht) — eine rote Zahl wäre
  // für die Hälfte der Nutzung schlicht falsch.
  const stats = [
    { value: currentWeight ? `${currentWeight}` : '—', unit: 'kg', label: 'Aktuell' },
    { value: targetWeight ? `${targetWeight}` : '—', unit: 'kg', label: 'Ziel' },
    { value: diff ? `${parseFloat(diff) > 0 ? '+' : ''}${diff}` : '—', unit: 'kg', label: 'Bis zum Ziel' },
    { value: trend ? `${parseFloat(trend) > 0 ? '+' : ''}${trend}` : '—', unit: 'kg', label: 'Seit letztem Eintrag' },
  ];

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
    >
      <ScrollView style={styles.container} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Animated.View style={{ opacity: fadeAnim }}>
          <BackButton />

          <View style={styles.header}>
            <Text style={styles.caption}>Körpergewicht</Text>
            <Text style={styles.title}>Gewicht</Text>
          </View>

          {/* Kacheln nur, wenn es überhaupt ein Gewicht gibt — vier Mal "—" ist keine
              Information, sondern Platzhalter. */}
          {currentWeight > 0 && (
            <View style={styles.statsGrid}>
              {stats.map(stat => (
                <Card key={stat.label} padding="sm" style={styles.statCard}>
                  <View style={styles.statValueRow}>
                    <Text style={styles.statValue}>{stat.value}</Text>
                    <Text style={styles.statUnit}>{stat.unit}</Text>
                  </View>
                  <Text style={styles.statLabel}>{stat.label}</Text>
                </Card>
              ))}
            </View>
          )}

          {last30.length >= 2 && (
            <Card style={styles.section}>
              <Text style={styles.sectionTitle}>Verlauf</Text>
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
                style={styles.chart}
                withInnerLines
                withOuterLines={false}
                fromZero={false}
              />
              {targetWeight > 0 && (
                <View style={styles.legend}>
                  <View style={styles.legendItem}>
                    <View style={[styles.legendDot, { backgroundColor: theme.blue }]} />
                    <Text style={styles.legendText}>Gewicht</Text>
                  </View>
                  <View style={styles.legendItem}>
                    <View style={[styles.legendDot, { backgroundColor: theme.textTertiary }]} />
                    <Text style={styles.legendText}>Ziel</Text>
                  </View>
                </View>
              )}
            </Card>
          )}

          <TouchableOpacity
            style={todayLogged ? styles.secondaryBtn : styles.primaryBtn}
            onPress={() => setShowModal(true)}
            activeOpacity={0.85}
          >
            <Text style={todayLogged ? styles.secondaryBtnText : styles.primaryBtnText}>
              {todayLogged ? 'Heutiges Gewicht bearbeiten' : 'Gewicht heute eintragen'}
            </Text>
          </TouchableOpacity>

          {entries.length > 0 && (
            <Card padding="none" style={styles.section}>
              <Text style={[styles.sectionTitle, styles.listTitle]}>Letzte Einträge</Text>
              {entries.slice(-14).reverse().map((entry, i, arr) => (
                <View key={entry.date} style={[styles.entryRow, i < arr.length - 1 && styles.entryRowDivider]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.entryDate}>{formatDate(entry.date)}</Text>
                    {entry.note && <Text style={styles.entryNote}>{entry.note}</Text>}
                  </View>
                  <Text style={styles.entryWeight}>{entry.weight} kg</Text>
                  <TouchableOpacity
                    style={styles.deleteBtn}
                    onPress={() => deleteEntry(entries.length - 1 - i)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.deleteBtnText}>×</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </Card>
          )}

          {entries.length === 0 && (
            <EmptyState
              title="Noch keine Gewichtsdaten"
              description="Trage dein Gewicht morgens nüchtern ein, vor dem Frühstück. Das ist der Zeitpunkt mit der geringsten Schwankung."
              actionLabel="Gewicht eintragen"
              onAction={() => setShowModal(true)}
              hint="Ab zwei Einträgen zeichnet Stride hier den Verlauf."
              style={styles.section}
            />
          )}

          <View style={{ height: space.xxl * 2 }} />
        </Animated.View>
      </ScrollView>

      <Modal visible={showModal} transparent animationType="slide" onRequestClose={() => setShowModal(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={{ flex: 1, justifyContent: 'flex-end' }}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Gewicht eintragen</Text>

            <View>
              <Text style={styles.inputLabel}>Gewicht in kg</Text>
              <TextInput
                style={styles.input}
                placeholder={String(currentWeight || '70.0')}
                placeholderTextColor={theme.textTertiary}
                value={weightInput}
                onChangeText={setWeightInput}
                keyboardType="decimal-pad"
                autoFocus
              />
            </View>

            <View>
              <Text style={styles.inputLabel}>Notiz (optional)</Text>
              <TextInput
                style={styles.input}
                placeholder="z.B. nach dem Frühstück"
                placeholderTextColor={theme.textTertiary}
                value={noteInput}
                onChangeText={setNoteInput}
              />
            </View>

            <TouchableOpacity style={styles.primaryBtn} onPress={saveWeight} activeOpacity={0.85}>
              <Text style={styles.primaryBtnText}>Speichern</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.textBtn} onPress={() => setShowModal(false)} activeOpacity={0.7}>
              <Text style={styles.textBtnText}>Abbrechen</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </KeyboardAvoidingView>
  );
}

function getStyles(theme: ReturnType<typeof getFullPalette>) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.bg, paddingHorizontal: space.lg },

    header: { marginBottom: space.xl },
    caption: { ...type.caption, color: theme.textSecondary, marginBottom: space.xs },
    title: { ...type.title, color: theme.textPrimary },

    statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginBottom: space.xl },
    statCard: { width: `48%` },
    statValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.xs },
    statValue: { ...type.title, color: theme.textPrimary },
    statUnit: { ...type.label, color: theme.textSecondary },
    statLabel: { ...type.caption, color: theme.textSecondary, marginTop: space.xs },

    section: { marginBottom: space.xl },
    sectionTitle: { ...type.heading, color: theme.textPrimary, marginBottom: space.md },
    listTitle: { paddingHorizontal: space.lg, paddingTop: space.lg, marginBottom: space.sm },

    chart: { borderRadius: radius.card, marginLeft: -space.lg },
    legend: { flexDirection: 'row', gap: space.lg, marginTop: space.sm },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    legendDot: { width: 8, height: 8, borderRadius: radius.pill },
    legendText: { ...type.caption, color: theme.textSecondary },

    primaryBtn: { backgroundColor: theme.blue, borderRadius: radius.card, padding: space.lg, alignItems: 'center', marginBottom: space.xl },
    primaryBtnText: { ...type.body, fontWeight: '600', color: '#fff' },
    secondaryBtn: { backgroundColor: theme.cardSecondary, borderRadius: radius.card, padding: space.lg, alignItems: 'center', marginBottom: space.xl },
    secondaryBtnText: { ...type.body, fontWeight: '600', color: theme.textPrimary },
    textBtn: { padding: space.md, alignItems: 'center' },
    textBtnText: { ...type.label, color: theme.textSecondary },

    entryRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
    entryRowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.borderLight },
    entryDate: { ...type.label, color: theme.textPrimary },
    entryNote: { ...type.caption, color: theme.textSecondary, marginTop: 2 },
    entryWeight: { ...type.heading, color: theme.textPrimary },
    deleteBtn: { width: 28, height: 28, borderRadius: radius.pill, backgroundColor: theme.cardSecondary, alignItems: 'center', justifyContent: 'center' },
    deleteBtnText: { ...type.body, color: theme.textSecondary, lineHeight: 20 },


    modalCard: {
      backgroundColor: theme.card, borderTopLeftRadius: space.xl, borderTopRightRadius: space.xl,
      padding: space.xl, gap: space.lg,
    },
    modalTitle: { ...type.title, color: theme.textPrimary },
    inputLabel: { ...type.caption, color: theme.textSecondary, marginBottom: space.sm },
    input: {
      backgroundColor: theme.cardSecondary, borderRadius: radius.card,
      paddingHorizontal: space.lg, paddingVertical: space.md,
      ...type.body, color: theme.textPrimary,
    },
  });
}
