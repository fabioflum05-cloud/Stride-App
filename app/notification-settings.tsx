// app/notification-settings.tsx
// Beispiel-Screen für das Design-Regelwerk: alle Abstände, Radien und Schriftgrößen
// kommen aus constants/design.ts, alle Flächen aus components/Card.tsx.

import BackButton from '@/components/BackButton';
import { Card } from '@/components/Card';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { radius, space, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  getNotificationSettings,
  NotificationSettings,
  requestNotificationPermissions,
  saveNotificationSettings,
} from '../utils/notifications';

/** 1 = Sonntag … 7 = Samstag (Konvention von expo-notifications) */
const WEEKDAYS = [
  { value: 2, label: 'Mo' },
  { value: 3, label: 'Di' },
  { value: 4, label: 'Mi' },
  { value: 5, label: 'Do' },
  { value: 6, label: 'Fr' },
  { value: 7, label: 'Sa' },
  { value: 1, label: 'So' },
] as const;

function timeToDate(hour: number, minute: number): Date {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d;
}

function formatTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export default function NotificationSettingsScreen() {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const styles = getStyles(theme);
  const [settings, setSettings] = useState<NotificationSettings>(DEFAULT_NOTIFICATION_SETTINGS);
  const [showMorningPicker, setShowMorningPicker] = useState(false);
  const [showHealthPicker, setShowHealthPicker] = useState(false);
  const [showTrainingPicker, setShowTrainingPicker] = useState(false);
  const [saved, setSaved] = useState(false);

  useFocusEffect(useCallback(() => {
    getNotificationSettings().then(setSettings);
    setSaved(false);
  }, []));

  function update<K extends keyof NotificationSettings>(key: K, value: NotificationSettings[K]) {
    setSettings(prev => ({ ...prev, [key]: value }));
    setSaved(false);
  }

  async function handleSave() {
    if (
      settings.morningReminderEnabled || settings.healthReminderEnabled ||
      settings.trainingReminderEnabled || settings.nutritionReminderEnabled
    ) {
      const granted = await requestNotificationPermissions();
      if (!granted) {
        Alert.alert(
          'Mitteilungen nicht erlaubt',
          'Erlaube Stride Mitteilungen in den iOS-Einstellungen, damit Erinnerungen ankommen.'
        );
        return;
      }
    }
    await saveNotificationSettings(settings, 'de');
    setSaved(true);
  }

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      <BackButton />

      <View style={styles.header}>
        <Text style={styles.caption}>Mitteilungen</Text>
        <Text style={styles.title}>Erinnerungen</Text>
      </View>

      {/* Morgen-Check */}
      <Card style={styles.section}>
        <View style={styles.rowHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Morgen-Check</Text>
            <Text style={styles.cardDesc}>
              Erinnert dich kurz nach dem Aufstehen an HRV, Stimmung und Tags.
            </Text>
          </View>
          <Switch
            value={settings.morningReminderEnabled}
            onValueChange={v => update('morningReminderEnabled', v)}
            trackColor={{ false: theme.border, true: theme.blue }}
          />
        </View>

        {settings.morningReminderEnabled && (
          <View style={styles.timeRow}>
            <Text style={styles.rowLabel}>Uhrzeit</Text>
            <TouchableOpacity style={styles.timeBtn} onPress={() => setShowMorningPicker(true)} activeOpacity={0.7}>
              <Text style={styles.timeBtnText}>
                {formatTime(settings.morningReminderHour, settings.morningReminderMinute)}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {showMorningPicker && (
          <DateTimePicker
            value={timeToDate(settings.morningReminderHour, settings.morningReminderMinute)}
            mode="time"
            is24Hour
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            onChange={(_, date) => {
              if (Platform.OS !== 'ios') setShowMorningPicker(false);
              if (date) {
                update('morningReminderHour', date.getHours());
                update('morningReminderMinute', date.getMinutes());
              }
            }}
          />
        )}
      </Card>

      {/* Health-Erinnerung */}
      <Card style={styles.section}>
        <View style={styles.rowHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Täglicher Check-in</Text>
            <Text style={styles.cardDesc}>
              Erinnert dich daran, Schlaf, HRV und Stimmung einzutragen.
            </Text>
          </View>
          <Switch
            value={settings.healthReminderEnabled}
            onValueChange={v => update('healthReminderEnabled', v)}
            trackColor={{ false: theme.border, true: theme.blue }}
          />
        </View>

        {settings.healthReminderEnabled && (
          <View style={styles.timeRow}>
            <Text style={styles.rowLabel}>Uhrzeit</Text>
            <TouchableOpacity style={styles.timeBtn} onPress={() => setShowHealthPicker(true)} activeOpacity={0.7}>
              <Text style={styles.timeBtnText}>
                {formatTime(settings.healthReminderHour, settings.healthReminderMinute)}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {showHealthPicker && (
          <DateTimePicker
            value={timeToDate(settings.healthReminderHour, settings.healthReminderMinute)}
            mode="time"
            is24Hour
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            onChange={(_, date) => {
              if (Platform.OS !== 'ios') setShowHealthPicker(false);
              if (date) {
                update('healthReminderHour', date.getHours());
                update('healthReminderMinute', date.getMinutes());
              }
            }}
          />
        )}
      </Card>

      {/* Trainings-Erinnerung */}
      <Card style={styles.section}>
        <View style={styles.rowHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Trainingstag</Text>
            <Text style={styles.cardDesc}>
              Ein wöchentlicher Hinweis an deinem festen Trainingstag.
            </Text>
          </View>
          <Switch
            value={settings.trainingReminderEnabled}
            onValueChange={v => update('trainingReminderEnabled', v)}
            trackColor={{ false: theme.border, true: theme.blue }}
          />
        </View>

        {settings.trainingReminderEnabled && (
          <>
            <View style={styles.weekdayBlock}>
              <Text style={styles.rowLabel}>Wochentag</Text>
              <View style={styles.weekdayRow}>
                {WEEKDAYS.map(w => {
                  const active = settings.trainingReminderWeekday === w.value;
                  return (
                    <TouchableOpacity
                      key={w.value}
                      style={[styles.weekdayChip, active && styles.weekdayChipActive]}
                      onPress={() => update('trainingReminderWeekday', w.value)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.weekdayChipText, active && styles.weekdayChipTextActive]}>
                        {w.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.timeRow}>
              <Text style={styles.rowLabel}>Uhrzeit</Text>
              <TouchableOpacity style={styles.timeBtn} onPress={() => setShowTrainingPicker(true)} activeOpacity={0.7}>
                <Text style={styles.timeBtnText}>
                  {formatTime(settings.trainingReminderHour, settings.trainingReminderMinute)}
                </Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {showTrainingPicker && (
          <DateTimePicker
            value={timeToDate(settings.trainingReminderHour, settings.trainingReminderMinute)}
            mode="time"
            is24Hour
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            onChange={(_, date) => {
              if (Platform.OS !== 'ios') setShowTrainingPicker(false);
              if (date) {
                update('trainingReminderHour', date.getHours());
                update('trainingReminderMinute', date.getMinutes());
              }
            }}
          />
        )}
      </Card>

      {/* Ernährungs-Erinnerung */}
      <Card style={styles.section}>
        <View style={styles.rowHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Nach dem Training</Text>
            <Text style={styles.cardDesc}>
              30 Minuten nach einem Training ein Hinweis auf eine proteinreiche Mahlzeit.
            </Text>
          </View>
          <Switch
            value={settings.nutritionReminderEnabled}
            onValueChange={v => update('nutritionReminderEnabled', v)}
            trackColor={{ false: theme.border, true: theme.blue }}
          />
        </View>
      </Card>

      <TouchableOpacity style={styles.primaryBtn} onPress={handleSave} activeOpacity={0.85}>
        <Text style={styles.primaryBtnText}>{saved ? 'Gespeichert' : 'Speichern'}</Text>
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
    rowHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
    cardTitle: { ...type.heading, color: theme.textPrimary, marginBottom: space.xs },
    cardDesc: { ...type.label, color: theme.textSecondary },

    rowLabel: { ...type.label, color: theme.textSecondary },
    timeRow: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      marginTop: space.lg, paddingTop: space.lg,
      borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.borderLight,
    },
    timeBtn: {
      backgroundColor: theme.cardSecondary, borderRadius: radius.pill,
      paddingHorizontal: space.lg, paddingVertical: space.sm,
    },
    timeBtnText: { ...type.body, fontWeight: '600', color: theme.textPrimary },

    weekdayBlock: {
      marginTop: space.lg, paddingTop: space.lg, gap: space.sm,
      borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.borderLight,
    },
    weekdayRow: { flexDirection: 'row', gap: space.sm },
    weekdayChip: {
      flex: 1, paddingVertical: space.md, borderRadius: radius.pill,
      backgroundColor: theme.cardSecondary, alignItems: 'center',
    },
    weekdayChipActive: { backgroundColor: theme.blue },
    weekdayChipText: { ...type.label, fontWeight: '600', color: theme.textSecondary },
    weekdayChipTextActive: { color: '#fff' },

    primaryBtn: {
      backgroundColor: theme.blue, borderRadius: radius.card,
      padding: space.lg, alignItems: 'center', marginTop: space.md,
    },
    primaryBtnText: { ...type.body, fontWeight: '600', color: '#fff' },
  });
}
