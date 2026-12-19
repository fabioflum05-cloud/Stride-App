// app/sleep-details.tsx
// Detailansicht der letzten Nacht. Die HRV-Eingabe ist hier entfallen — HRV wird
// ausschliesslich im Morgen-Check erfasst (components/MorningSheet.tsx), damit es
// genau einen Ort für diesen Wert gibt.

import BackButton from '@/components/BackButton';
import { Card } from '@/components/Card';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { radius, space, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';

type LastSleep = {
  date?: string;
  schlafStunden?: number;
  schlafMin?: number;
  sleepScore?: number;
  deep?: number;
  rem?: number;
  light?: number;
  awake?: number;
  hrv?: number;
  tiefsterPuls?: number;
  avgPuls?: number;
  restingHR?: number;
  bedtime?: string;
  wakeTime?: string;
  source?: string;
};

function isToday(dateStr?: string): boolean {
  if (!dateStr) return false;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return false;
  return d.toDateString() === new Date().toDateString();
}

function formatTime(raw?: string): string {
  if (!raw) return '—';
  try {
    const d = new Date(raw);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch { return '—'; }
}

function formatDuration(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (h <= 0) return `${m} min`;
  return `${h} h ${m} min`;
}

export default function SleepDetailsScreen() {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const styles = getStyles(theme);
  const [sleep, setSleep] = useState<LastSleep | null>(null);

  useFocusEffect(useCallback(() => { load(); }, []));

  async function load() {
    const raw = await AsyncStorage.getItem('lastSleep');
    if (raw) {
      const s: LastSleep = JSON.parse(raw);
      setSleep(isToday(s.date) ? s : null);
    } else {
      setSleep(null);
    }
  }

  if (!sleep) {
    return (
      <View style={styles.container}>
        <BackButton />
        <View style={styles.header}>
          <Text style={styles.caption}>Letzte Nacht</Text>
          <Text style={styles.title}>Schlafdetails</Text>
        </View>
        <Card>
          <Text style={styles.body}>
            Für heute liegen noch keine Schlafdaten vor. Synchronisiere Apple Health oder
            trage deinen Schlaf manuell ein.
          </Text>
          <TouchableOpacity style={styles.primaryBtn} onPress={() => router.push('/sleep' as any)} activeOpacity={0.85}>
            <Text style={styles.primaryBtnText}>Schlaf eintragen</Text>
          </TouchableOpacity>
        </Card>
      </View>
    );
  }

  const schlafMin = sleep.schlafMin ?? Math.round((sleep.schlafStunden ?? 0) * 60);
  const deepMin = sleep.deep ?? 0;
  const remMin = sleep.rem ?? 0;
  const lightMin = sleep.light ?? Math.max(0, schlafMin - deepMin - remMin);
  const awakeMin = sleep.awake ?? 0;
  const totalForBar = Math.max(1, deepMin + remMin + lightMin + awakeMin);

  const phases = [
    { key: 'deep', label: 'Tiefschlaf', min: deepMin, color: theme.blue },
    { key: 'rem', label: 'REM', min: remMin, color: theme.blueMid },
    { key: 'light', label: 'Leichtschlaf', min: lightMin, color: theme.textSecondary },
    { key: 'awake', label: 'Wach', min: awakeMin, color: theme.textTertiary },
  ].filter(p => p.min > 0);

  const score = sleep.sleepScore ?? 0;

  const vitals = [
    { label: 'Tiefster Puls', value: sleep.tiefsterPuls ?? sleep.restingHR, unit: 'bpm' },
    { label: 'Ø Puls', value: sleep.avgPuls, unit: 'bpm' },
    { label: 'HRV', value: sleep.hrv, unit: 'ms' },
  ];

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      <BackButton />

      <View style={styles.header}>
        <Text style={styles.caption}>Letzte Nacht</Text>
        <Text style={styles.title}>Schlafdetails</Text>
      </View>

      <Card style={styles.section}>
        <View style={styles.scoreRow}>
          <View>
            <Text style={styles.scoreValue}>{score || '–'}</Text>
            <Text style={styles.scoreLabel}>Sleep Score</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.durationValue}>{formatDuration(schlafMin)}</Text>
            <Text style={styles.timeText}>
              {formatTime(sleep.bedtime)} – {formatTime(sleep.wakeTime)}
            </Text>
          </View>
        </View>
      </Card>

      {phases.length > 0 && (
        <Card style={styles.section}>
          <Text style={styles.sectionTitle}>Schlafphasen</Text>
          <View style={styles.barRow}>
            {phases.map(p => (
              <View key={p.key} style={{ flex: p.min, backgroundColor: p.color, height: '100%' }} />
            ))}
          </View>
          <View style={{ gap: space.sm, marginTop: space.md }}>
            {phases.map(p => (
              <View key={p.key} style={styles.legendRow}>
                <View style={[styles.legendDot, { backgroundColor: p.color }]} />
                <Text style={styles.legendLabel}>{p.label}</Text>
                <Text style={styles.legendValue}>{formatDuration(p.min)}</Text>
                <Text style={styles.legendPct}>{Math.round((p.min / totalForBar) * 100)} %</Text>
              </View>
            ))}
          </View>
        </Card>
      )}

      <Card style={styles.section}>
        <Text style={styles.sectionTitle}>Herzfrequenz & HRV</Text>
        <View style={styles.statsGrid}>
          {vitals.map(stat => (
            <View key={stat.label} style={styles.statItem}>
              <Text style={styles.statValue}>
                {stat.value ? `${stat.value}` : '–'}
                {stat.value ? <Text style={styles.statUnit}> {stat.unit}</Text> : null}
              </Text>
              <Text style={styles.statLabel}>{stat.label}</Text>
            </View>
          ))}
        </View>
        {!sleep.hrv && (
          <Text style={styles.hint}>HRV trägst du im Morgen-Check ein.</Text>
        )}
      </Card>

      {sleep.source === 'apple_health' && (
        <Text style={styles.sourceText}>Aus Apple Health synchronisiert</Text>
      )}

      <TouchableOpacity style={styles.secondaryBtn} onPress={() => router.push('/sleep' as any)} activeOpacity={0.85}>
        <Text style={styles.secondaryBtnText}>Schlafeintrag bearbeiten</Text>
      </TouchableOpacity>

      <View style={{ height: space.xxl * 2 }} />
    </ScrollView>
  );
}

function getStyles(theme: ReturnType<typeof getFullPalette>) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.bg, paddingHorizontal: space.lg },

    header: { marginBottom: space.xl },
    caption: { ...type.caption, color: theme.textSecondary, marginBottom: space.xs },
    title: { ...type.title, color: theme.textPrimary },

    section: { marginBottom: space.md },
    sectionTitle: { ...type.heading, color: theme.textPrimary, marginBottom: space.md },
    body: { ...type.body, color: theme.textSecondary },
    hint: { ...type.caption, color: theme.textSecondary, marginTop: space.md },

    scoreRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
    scoreValue: { ...type.display, color: theme.textPrimary },
    scoreLabel: { ...type.caption, color: theme.textSecondary },
    durationValue: { ...type.heading, color: theme.textPrimary },
    timeText: { ...type.label, color: theme.textSecondary, marginTop: space.xs },

    barRow: { flexDirection: 'row', height: 10, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: theme.cardSecondary },
    legendRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    legendDot: { width: 8, height: 8, borderRadius: radius.pill },
    legendLabel: { flex: 1, ...type.label, color: theme.textPrimary },
    legendValue: { ...type.label, color: theme.textSecondary },
    legendPct: { ...type.caption, color: theme.textTertiary, width: 44, textAlign: 'right' },

    statsGrid: { flexDirection: 'row', justifyContent: 'space-between' },
    statItem: { alignItems: 'center', flex: 1 },
    statValue: { ...type.heading, color: theme.textPrimary },
    statUnit: { ...type.caption, color: theme.textSecondary },
    statLabel: { ...type.caption, color: theme.textSecondary, marginTop: space.xs, textAlign: 'center' },

    sourceText: { ...type.caption, color: theme.textSecondary, textAlign: 'center', marginBottom: space.md },

    primaryBtn: { backgroundColor: theme.blue, borderRadius: radius.card, padding: space.lg, alignItems: 'center', marginTop: space.lg },
    primaryBtnText: { ...type.body, fontWeight: '600', color: '#fff' },
    secondaryBtn: { backgroundColor: theme.cardSecondary, borderRadius: radius.card, padding: space.lg, alignItems: 'center' },
    secondaryBtnText: { ...type.body, fontWeight: '600', color: theme.textPrimary },
  });
}
