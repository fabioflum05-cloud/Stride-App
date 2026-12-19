// components/MorningSheet.tsx
// Der Morgen-Check: ein Sheet, ein Hauptbutton, unter 20 Sekunden.
// Ersetzt die vier Zeilen "Heute erledigen", app/checkin.tsx und die verstreuten
// HRV-Eingaben. HRV wird NIE vorbefüllt — Apple Health darf vorbefüllen, der Vortag
// erscheint nur als graue Referenz, und "Überspringen" bedeutet wirklich kein Wert.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, ScrollView,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { radius, space, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';
import { fetchTodayHRV, saveManualHRV } from '../utils/applehealth';
import { JOURNAL_TAGS } from '../utils/journalInsights';
import {
  DEFAULT_MOOD, dayKey, formatReminderTime, HrvSource, MOOD_LEVELS,
  MorningEntry, parseHrvInput, ReminderTime, suggestReminderTime,
} from '../utils/morningFlow';
import { saveMorningEntry } from '../utils/morningStore';
import {
  getNotificationSettings, MORNING_REMINDER_ASKED_KEY,
  requestNotificationPermissions, saveNotificationSettings,
} from '../utils/notifications';

interface SleepHead {
  hours: number;
  score: number;
  hasToday: boolean;
}

function formatHours(hours: number): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return m > 0 ? `${h} h ${m} min` : `${h} h`;
}

function isToday(dateStr?: string): boolean {
  if (!dateStr) return false;
  const d = new Date(dateStr);
  return !isNaN(d.getTime()) && d.toDateString() === new Date().toDateString();
}

export function MorningSheet({ visible, onClose, onSaved }: {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const styles = getStyles(theme);

  const [loading, setLoading] = useState(true);
  const [sleepHead, setSleepHead] = useState<SleepHead>({ hours: 0, score: 0, hasToday: false });
  const [hrvInput, setHrvInput] = useState('');
  const [hrvSource, setHrvSource] = useState<HrvSource | null>(null);
  const [hrvSkipped, setHrvSkipped] = useState(false);
  const [yesterdayHrv, setYesterdayHrv] = useState<number | null>(null);
  const [mood, setMood] = useState(DEFAULT_MOOD);
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);

  // Erinnerungs-Nachfrage: erscheint einmalig nach dem ersten gespeicherten Morgen-Check.
  // `wake` ist die ermittelte übliche Aufwachzeit, `at` der daraus abgeleitete Vorschlag.
  const [reminderAsk, setReminderAsk] = useState<{ wake: ReminderTime; at: ReminderTime } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rawSleep, rawHealth] = await Promise.all([
        AsyncStorage.getItem('lastSleep'),
        AsyncStorage.getItem('stride_health_history'),
      ]);

      const sleep = rawSleep ? JSON.parse(rawSleep) : null;
      const hasToday = isToday(sleep?.date);
      setSleepHead({
        hours: hasToday ? (sleep?.schlafStunden ?? 0) : 0,
        score: hasToday ? (sleep?.sleepScore ?? 0) : 0,
        hasToday,
      });

      // Gestriger HRV nur als Referenz — wird nicht ins Feld übernommen.
      const history: { date: string; hrv: number | null }[] = rawHealth ? JSON.parse(rawHealth) : [];
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const yKey = dayKey(yesterday);
      setYesterdayHrv(history.find(h => h.date === yKey)?.hrv ?? null);

      // Apple Health darf vorbefüllen, wenn es für heute einen Wert hat.
      const fromHealth = await fetchTodayHRV();
      if (fromHealth !== null) {
        setHrvInput(String(fromHealth));
        setHrvSource('apple_health');
      } else {
        setHrvInput('');
        setHrvSource(null);
      }

      setHrvSkipped(false);
      setMood(DEFAULT_MOOD);
      setTags([]);
      setNote('');
      setSaveWarning(null);
      setReminderAsk(null);
    } catch {
      // Sheet bleibt bedienbar, auch wenn nichts geladen werden konnte.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (visible) load(); }, [visible, load]);

  function toggleTag(id: string) {
    setTags(prev => prev.includes(id) ? prev.filter(t => t !== id) : [...prev, id]);
  }

  function onChangeHrv(text: string) {
    setHrvInput(text);
    setHrvSkipped(false);
    // Sobald von Hand getippt wird, ist der Wert keine Apple-Health-Übernahme mehr.
    if (hrvSource === 'apple_health') setHrvSource(null);
  }

  function skipHrv() {
    setHrvInput('');
    setHrvSource(null);
    setHrvSkipped(true);
  }

  /** Fragt einmalig nach der Push-Erinnerung, Vorschlag aus den eigenen Aufwachzeiten. */
  async function maybeAskForReminder(): Promise<boolean> {
    try {
      const [asked, settings, rawHistory] = await Promise.all([
        AsyncStorage.getItem(MORNING_REMINDER_ASKED_KEY),
        getNotificationSettings(),
        AsyncStorage.getItem('sleepHistory'),
      ]);
      if (asked || settings.morningReminderEnabled) return false;

      const history: { wakeTime?: string; date?: string }[] = rawHistory ? JSON.parse(rawHistory) : [];
      const wakeTimes = history
        .map(h => h.wakeTime ?? h.date)
        .filter((t): t is string => typeof t === 'string');
      const wake = suggestReminderTime(wakeTimes, 0);
      const suggestion = suggestReminderTime(wakeTimes);
      if (!wake || !suggestion) return false;

      setReminderAsk({ wake, at: suggestion });
      return true;
    } catch {
      return false;
    }
  }

  async function acceptReminder(time: ReminderTime) {
    try {
      const granted = await requestNotificationPermissions();
      const settings = await getNotificationSettings();
      await saveNotificationSettings({
        ...settings,
        morningReminderEnabled: granted,
        morningReminderHour: time.hour,
        morningReminderMinute: time.minute,
      }, 'de');
      await AsyncStorage.setItem(MORNING_REMINDER_ASKED_KEY, 'true');
    } catch {
      // Erinnerung ist Komfort — ein Fehlschlag darf den Check nicht aufhalten.
    }
    setReminderAsk(null);
    onSaved();
  }

  async function declineReminder() {
    try {
      await AsyncStorage.setItem(MORNING_REMINDER_ASKED_KEY, 'true');
    } catch {}
    setReminderAsk(null);
    onSaved();
  }

  async function finish() {
    setSaving(true);
    setSaveWarning(null);
    try {
      const hrvValue = hrvSkipped ? null : parseHrvInput(hrvInput);
      let storedSource: HrvSource | null = null;

      if (hrvValue !== null) {
        const ok = await saveManualHRV(hrvValue);
        if (!ok) {
          // saveManualHRV() konnte die Health-Sperre nicht bekommen — nicht stillschweigend
          // weitermachen, sonst wäre der Wert verloren.
          setSaveWarning('HRV konnte gerade nicht gespeichert werden — Apple Health synchronisiert noch. Bitte gleich nochmal auf Fertig tippen.');
          setSaving(false);
          return;
        }
        storedSource = hrvSource === 'apple_health' ? 'apple_health' : 'manual';
      }

      const entry: MorningEntry = {
        date: dayKey(new Date()),
        hrv: hrvValue,
        hrvSource: storedSource,
        mood,
        tags,
        note: note.trim(),
        savedAt: new Date().toISOString(),
      };
      await saveMorningEntry(entry);

      const asking = await maybeAskForReminder();
      if (!asking) onSaved();
    } catch {
      setSaveWarning('Speichern fehlgeschlagen. Bitte nochmal versuchen.');
    } finally {
      setSaving(false);
    }
  }

  const hrvValid = hrvSkipped || hrvInput.trim() === '' || parseHrvInput(hrvInput) !== null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={styles.overlay}>
          <View style={styles.sheet}>
            <View style={styles.grabber} />

            {reminderAsk ? (
              <View style={styles.reminderBlock}>
                <Text style={styles.sectionTitle}>Morgens erinnern?</Text>
                <Text style={styles.body}>
                  Du wachst meistens gegen {formatReminderTime(reminderAsk.wake)} auf.
                  Soll Stride dich um {formatReminderTime(reminderAsk.at)} an den Morgen-Check erinnern?
                </Text>
                <TouchableOpacity style={styles.primaryBtn} onPress={() => acceptReminder(reminderAsk.at)} activeOpacity={0.85}>
                  <Text style={styles.primaryBtnText}>Ja, um {formatReminderTime(reminderAsk.at)}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.textBtn} onPress={declineReminder} activeOpacity={0.7}>
                  <Text style={styles.textBtnText}>Nicht erinnern</Text>
                </TouchableOpacity>
              </View>
            ) : loading ? (
              <View style={styles.loadingBlock}>
                <ActivityIndicator color={theme.blue} />
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                {/* Kopf: Schlaf von heute */}
                <View style={styles.head}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.caption}>Morgen-Check</Text>
                    <Text style={styles.title}>Guten Morgen</Text>
                  </View>
                  <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
                    <Text style={styles.closeBtnText}>Später</Text>
                  </TouchableOpacity>
                </View>

                {sleepHead.hasToday ? (
                  <View style={styles.sleepRow}>
                    <View>
                      <Text style={styles.sleepValue}>{formatHours(sleepHead.hours)}</Text>
                      <Text style={styles.sleepLabel}>Geschlafen</Text>
                    </View>
                    <View style={styles.sleepDivider} />
                    <View>
                      <Text style={styles.sleepValue}>{sleepHead.score || '–'}</Text>
                      <Text style={styles.sleepLabel}>Sleep Score</Text>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.sleepMissing}
                    onPress={() => { onClose(); router.push('/sleep' as any); }}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.body}>Für heute liegt noch kein Schlaf aus Apple Health vor.</Text>
                    <Text style={styles.linkText}>Schlaf manuell eintragen</Text>
                  </TouchableOpacity>
                )}

                {/* HRV */}
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>HRV</Text>
                  <View style={styles.hrvRow}>
                    <TextInput
                      style={[styles.hrvInput, !hrvValid && styles.hrvInputInvalid]}
                      value={hrvInput}
                      onChangeText={onChangeHrv}
                      placeholder="ms"
                      placeholderTextColor={theme.textTertiary}
                      keyboardType="number-pad"
                      maxLength={3}
                    />
                    <TouchableOpacity style={styles.skipBtn} onPress={skipHrv} activeOpacity={0.7}>
                      <Text style={styles.skipBtnText}>Überspringen</Text>
                    </TouchableOpacity>
                  </View>

                  {hrvSource === 'apple_health' && (
                    <Text style={styles.hint}>Aus Apple Health übernommen</Text>
                  )}
                  {hrvSkipped && (
                    <Text style={styles.hint}>Übersprungen — heute ohne HRV-Wert.</Text>
                  )}
                  {!hrvSkipped && hrvSource !== 'apple_health' && yesterdayHrv !== null && (
                    <Text style={styles.hint}>gestern {yesterdayHrv} ms</Text>
                  )}
                  {!hrvValid && (
                    <Text style={styles.errorText}>Bitte einen Wert zwischen 1 und 300 eintragen.</Text>
                  )}
                </View>

                {/* Stimmung */}
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Wie fühlst du dich?</Text>
                  <View style={styles.moodRow}>
                    {MOOD_LEVELS.map(level => {
                      const active = mood === level.value;
                      return (
                        <TouchableOpacity
                          key={level.value}
                          style={[styles.moodBtn, active && styles.moodBtnActive]}
                          onPress={() => setMood(level.value)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.moodEmoji}>{level.emoji}</Text>
                          <Text style={[styles.moodLabel, active && styles.moodLabelActive]}>{level.label}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Tags für gestern */}
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Gestern</Text>
                  <Text style={styles.hint}>Mehrfachauswahl, alles optional.</Text>
                  <View style={styles.tagWrap}>
                    {JOURNAL_TAGS.map(tag => {
                      const active = tags.includes(tag.id);
                      return (
                        <TouchableOpacity
                          key={tag.id}
                          style={[styles.tag, active && styles.tagActive]}
                          onPress={() => toggleTag(tag.id)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.tagEmoji}>{tag.emoji}</Text>
                          <Text style={[styles.tagText, active && styles.tagTextActive]}>{tag.label}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  <TextInput
                    style={styles.noteInput}
                    value={note}
                    onChangeText={setNote}
                    placeholder="Notiz (optional)"
                    placeholderTextColor={theme.textTertiary}
                    maxLength={140}
                  />
                </View>

                {saveWarning && <Text style={styles.errorText}>{saveWarning}</Text>}

                <TouchableOpacity
                  style={[styles.primaryBtn, (saving || !hrvValid) && styles.primaryBtnDisabled]}
                  onPress={finish}
                  disabled={saving || !hrvValid}
                  activeOpacity={0.85}
                >
                  <Text style={styles.primaryBtnText}>{saving ? 'Speichere…' : 'Fertig'}</Text>
                </TouchableOpacity>

                <View style={{ height: space.xl }} />
              </ScrollView>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function getStyles(theme: ReturnType<typeof getFullPalette>) {
  return StyleSheet.create({
    overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: theme.card,
      borderTopLeftRadius: space.xl, borderTopRightRadius: space.xl,
      paddingHorizontal: space.xl, paddingTop: space.md, paddingBottom: space.xl,
      maxHeight: '92%',
    },
    grabber: {
      width: 36, height: 4, borderRadius: radius.pill, alignSelf: 'center',
      backgroundColor: theme.border, marginBottom: space.lg,
    },
    loadingBlock: { paddingVertical: space.xxl * 2, alignItems: 'center' },

    head: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.lg },
    caption: { ...type.caption, color: theme.textSecondary, marginBottom: space.xs },
    title: { ...type.title, color: theme.textPrimary },
    closeBtn: { paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.pill, backgroundColor: theme.cardSecondary },
    closeBtnText: { ...type.label, color: theme.textSecondary },

    sleepRow: {
      flexDirection: 'row', alignItems: 'center', gap: space.xl,
      backgroundColor: theme.cardSecondary, borderRadius: radius.card,
      padding: space.lg, marginBottom: space.xl,
    },
    sleepValue: { ...type.heading, color: theme.textPrimary },
    sleepLabel: { ...type.caption, color: theme.textSecondary, marginTop: 2 },
    sleepDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: theme.border },
    sleepMissing: {
      backgroundColor: theme.cardSecondary, borderRadius: radius.card,
      padding: space.lg, marginBottom: space.xl, gap: space.sm,
    },
    linkText: { ...type.label, fontWeight: '600', color: theme.blue },

    section: { marginBottom: space.xl },
    sectionTitle: { ...type.heading, color: theme.textPrimary, marginBottom: space.sm },
    body: { ...type.body, color: theme.textSecondary },
    hint: { ...type.caption, color: theme.textSecondary, marginTop: space.sm },
    errorText: { ...type.label, color: theme.red, marginTop: space.sm },

    hrvRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    hrvInput: {
      flex: 1, backgroundColor: theme.cardSecondary, borderRadius: radius.card,
      paddingHorizontal: space.lg, paddingVertical: space.md,
      ...type.title, color: theme.textPrimary,
      borderWidth: 1, borderColor: 'transparent',
    },
    hrvInputInvalid: { borderColor: theme.red },
    skipBtn: { paddingHorizontal: space.lg, paddingVertical: space.md, borderRadius: radius.pill, backgroundColor: theme.cardSecondary },
    skipBtnText: { ...type.label, color: theme.textSecondary },

    moodRow: { flexDirection: 'row', gap: space.sm },
    moodBtn: {
      flex: 1, alignItems: 'center', paddingVertical: space.md,
      borderRadius: radius.card, backgroundColor: theme.cardSecondary,
      borderWidth: 1, borderColor: 'transparent',
    },
    moodBtnActive: { borderColor: theme.blue, backgroundColor: theme.blueLight },
    moodEmoji: { fontSize: 22 },
    moodLabel: { ...type.caption, color: theme.textSecondary, marginTop: space.xs },
    moodLabelActive: { color: theme.blue, fontWeight: '600' },

    tagWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
    tag: {
      flexDirection: 'row', alignItems: 'center', gap: space.xs,
      paddingHorizontal: space.md, paddingVertical: space.sm,
      borderRadius: radius.pill, backgroundColor: theme.cardSecondary,
      borderWidth: 1, borderColor: 'transparent',
    },
    tagActive: { borderColor: theme.blue, backgroundColor: theme.blueLight },
    tagEmoji: { fontSize: 13 },
    tagText: { ...type.label, color: theme.textSecondary },
    tagTextActive: { color: theme.blue, fontWeight: '600' },

    noteInput: {
      marginTop: space.md, backgroundColor: theme.cardSecondary, borderRadius: radius.card,
      paddingHorizontal: space.lg, paddingVertical: space.md,
      ...type.body, color: theme.textPrimary,
    },

    reminderBlock: { paddingVertical: space.lg, gap: space.md },

    primaryBtn: {
      backgroundColor: theme.blue, borderRadius: radius.card,
      padding: space.lg, alignItems: 'center', marginTop: space.sm,
    },
    primaryBtnDisabled: { opacity: 0.5 },
    primaryBtnText: { ...type.body, fontWeight: '600', color: '#fff' },
    textBtn: { padding: space.md, alignItems: 'center' },
    textBtnText: { ...type.label, color: theme.textSecondary },
  });
}

export default MorningSheet;
