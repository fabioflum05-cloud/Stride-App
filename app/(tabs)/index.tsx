// app/(tabs)/index.tsx
// Startseite. Feste Kartenreihenfolge — die frühere Layout-Konfiguration
// (EditHomeCardsModal + utils/homeLayout.ts) ist entfallen.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated, Dimensions, Keyboard, KeyboardAvoidingView, Modal,
  Platform, ScrollView, StyleSheet, Text, TextInput,
  TouchableOpacity, View,
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { GradientBar } from '../../components/GradientBar';
import { MorningSheet } from '../../components/MorningSheet';
import { translateMuscle } from '../../constants/LanguageContext';
import { getFullPalette, THEME_MODES, useAppTheme } from '../../constants/ThemeContext';
import { getTrainingReadiness, recalcBodyBattery, TrainingReadiness } from '../../utils/applehealth';
import { hasMorningEntry } from '../../utils/morningStore';
import { getEffectiveNutritionGoal } from '../../utils/nutritionGoal';
import { syncWidgetData } from '../../utils/widgetData';

const W = Dimensions.get('window').width;
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

function isToday(d: string) {
  const t = new Date(), dd = new Date(d);
  return dd.getDate() === t.getDate() && dd.getMonth() === t.getMonth() && dd.getFullYear() === t.getFullYear();
}
function formatTime(raw: string): string {
  if (!raw) return '—';
  if (/^\d{2}:\d{2}$/.test(raw)) return raw;
  try {
    const d = new Date(raw);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch { return '—'; }
}
function todayKey() { return new Date().toISOString().slice(0, 10); }

// Renormalisiert die Gewichtung auf die tatsächlich vorhandenen Komponenten, statt einen
// erfundenen Neutralwert (50) für fehlende Check-in-/Battery-Daten einzusetzen — dasselbe Pattern
// wie in calculateSleepScore()/calcRecovery() (utils/applehealth.ts). Ein erfundener Neutralwert
// würde einen z.B. exzellenten Sleep Score künstlich Richtung Mittelmaß ziehen, nur weil an dem
// Tag noch kein Check-in gemacht wurde.
function calcScore(checkin: any, sleep: any, battery: any): number {
  let score = 0, w = 0;
  if (sleep?.sleepScore != null) {
    score += sleep.sleepScore * 0.30; w += 0.30;
  }
  if (checkin) {
    const e  = checkin.energie * 20;
    const st = (6 - checkin.stress) * 20;
    const m  = checkin.motivation * 20;
    score += e * 0.20 + st * 0.20 + m * 0.15; w += 0.20 + 0.20 + 0.15;
  }
  if (battery?.level != null) {
    score += battery.level * 0.15; w += 0.15;
  }
  return w > 0 ? Math.round(score / w) : 0;
}
function scoreColor(s: number, accent: string): string {
  if (s >= 80) return '#4ADE80';
  if (s >= 65) return accent;
  if (s >= 45) return '#FBBF24';
  if (s > 0)   return '#F87171';
  return 'rgba(128,128,128,0.3)';
}


function Ring({ value, size, stroke, color, track, children }: {
  value: number; size: number; stroke: number; color: string; track: string; children?: React.ReactNode;
}) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, { toValue: Math.min(value, 100) / 100, duration: 1200, useNativeDriver: false }).start();
  }, [value]);
  const dash = anim.interpolate({ inputRange: [0,1], outputRange: [circ, 0] });
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size/2} cy={size/2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <AnimatedCircle cx={size/2} cy={size/2} r={r} fill="none" stroke={color} strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={dash} />
      </Svg>
      {children}
    </View>
  );
}

function SectionLabel({ label, light }: { label: string; light?: boolean }) {
  return (
    <Text style={{ fontSize: 10, fontWeight: '700', letterSpacing: 2.5, textTransform: 'uppercase',
      marginBottom: 10, color: light ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)' }}>{label}</Text>
  );
}
function StatPill({ label, value, color, light }: { label: string; value: string; color: string; light?: boolean }) {
  return (
    <View style={{ alignItems: 'center', flex: 1 }}>
      <Text style={{ fontSize: 15, fontWeight: '700', color, letterSpacing: -0.3 }}>{value}</Text>
      <Text style={{ fontSize: 9, color: light ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)',
        textTransform: 'uppercase', letterSpacing: 1, marginTop: 3, fontWeight: '600' }}>{label}</Text>
    </View>
  );
}
function PillDivider({ light }: { light?: boolean }) {
  return <View style={{ width: 1, height: 28, backgroundColor: light ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)' }} />;
}

export default function HomeScreen() {
  const { colors, mode, setMode } = useAppTheme();
  const [checkin,   setCheckin]   = useState<any>(null);
  const [sleep,     setSleep]     = useState<any>(null);
  const [battery,   setBattery]   = useState<any>(null);
  const [profile,   setProfile]   = useState<any>(null);
  const [nutrition, setNutrition] = useState<any>(null);
  const [muscles,   setMuscles]   = useState<any>({});
  const [menuOpen,  setMenuOpen]  = useState(false);
  const [themePicker,  setThemePicker]  = useState(false);
  const [readiness,    setReadiness]    = useState<TrainingReadiness | null>(null);
  /** Schlaf von heute ist da, der Morgen-Check aber noch nicht gespeichert. */
  const [morningPending, setMorningPending] = useState(false);
  const [morningOpen,    setMorningOpen]    = useState(false);

  const fade     = useRef(new Animated.Value(0)).current;
  const menuX    = useRef(new Animated.Value(W)).current;
  const menuFade = useRef(new Animated.Value(0)).current;

  useFocusEffect(useCallback(() => {
    loadAll();
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 500, useNativeDriver: true }).start();
  }, []));

  async function loadAll() {
    try {
      const today = todayKey();
      await recalcBodyBattery();

      const [rc, rs, rb, rp, rn, effectiveGoal, morningDone, rm] = await Promise.all([
        AsyncStorage.getItem('lastCheckin'),
        AsyncStorage.getItem('lastSleep'),
        AsyncStorage.getItem('batteryData'),
        AsyncStorage.getItem('profile'),
        AsyncStorage.getItem(`nutrition_${today}`),
        getEffectiveNutritionGoal(),
        hasMorningEntry(),
        AsyncStorage.getItem('muscleRecovery'),
      ]);
      // lastCheckin wird nicht mehr geschrieben (checkin.tsx ist entfallen), aber weiterhin
      // gelesen: calcScore() renormalisiert ohne Check-in-Werte, Altbestand bleibt also gültig.
      if (rc) { const c = JSON.parse(rc); if (isToday(c.date ?? '')) setCheckin(c); }
      if (rs) { const s = JSON.parse(rs); if (isToday(s.date ?? '')) setSleep(s); }
      if (rb) { const b = JSON.parse(rb); if (isToday(b.date ?? '')) setBattery(b); }
      if (rp) setProfile(JSON.parse(rp));
      const nutriLog = rn ? JSON.parse(rn) : null;
      const nutriEntries: any[] = nutriLog?.entries ?? [];
      const nutriTotals = nutriEntries.reduce((s: any, e: any) => ({
        kcal: s.kcal + (e.macros?.kcal ?? 0),
        protein: s.protein + (e.macros?.protein ?? 0),
        carbs: s.carbs + (e.macros?.carbs ?? 0),
        fat: s.fat + (e.macros?.fat ?? 0),
      }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
      setNutrition({
        goal: effectiveGoal.kcal,
        eaten: Math.round(nutriTotals.kcal),
        protein: Math.round(nutriTotals.protein),
        carbs: Math.round(nutriTotals.carbs),
        fat: Math.round(nutriTotals.fat),
      });
      if (rm) setMuscles(JSON.parse(rm));
      setMorningPending(!morningDone && isToday(rs ? JSON.parse(rs)?.date : undefined));
      setReadiness(await getTrainingReadiness());
      syncWidgetData().catch(() => {});
    } catch {}
  }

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

  const score      = calcScore(checkin, sleep, battery);
  const sc         = scoreColor(score, colors.accent);
  const name       = profile?.name?.split(' ')[0] ?? 'Athlet';
  const initial    = name.charAt(0).toUpperCase();
  const sleepScore = sleep?.sleepScore ?? 0;
  const battLevel  = battery?.level ?? 0;
  const theme      = getFullPalette(colors);
  const isDark     = colors.isDark;
  const textPrimary = isDark ? '#F5F0EE' : '#1A1209';
  const textMuted   = isDark ? 'rgba(245,240,238,0.45)' : 'rgba(26,18,9,0.45)';
  const textDim     = isDark ? 'rgba(245,240,238,0.22)' : 'rgba(26,18,9,0.22)';
  const cardBorder  = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';

  const wakeDisplay = sleep?.wakeTime ? formatTime(sleep.wakeTime) : sleep?.date ? formatTime(sleep.date) : '—';
  const bedDisplay  = sleep?.bedtime ? formatTime(sleep.bedtime) : '—';
  const sleepHours  = sleep?.schlafStunden ?? sleep?.sleepHours ?? 0;
  const battColor   = battLevel >= 65 ? '#4ADE80' : battLevel >= 35 ? '#FBBF24' : battLevel > 0 ? '#F87171' : textDim;
  const kcalGoal    = nutrition?.goal ?? 2500;
  const kcalEaten   = nutrition?.eaten ?? 0;
  const kcalPct     = kcalGoal > 0 ? Math.min(100, Math.round((kcalEaten / kcalGoal) * 100)) : 0;
  const MUSCLES     = ['Brust','Rücken','Schultern','Bizeps','Trizeps','Quadrizeps','Hamstrings','Gluteus','Waden','Core','Abduktoren'];

  function getGreeting() {
    const h = new Date().getHours();
    if (h < 5)  return 'Gute Nacht';
    if (h < 12) return 'Guten Morgen';
    if (h < 18) return 'Guten Tag';
    return 'Guten Abend';
  }

  function scoreLabel(s: number) {
    if (s >= 80) return 'Optimal';
    if (s >= 65) return 'Gut';
    if (s >= 45) return 'Moderat';
    if (s > 0)   return 'Niedrig';
    return 'Kein Eintrag';
  }

  const menuItems = [
    { label: 'Erscheinungsbild', icon: '🎨', onPress: () => { closeMenu(); setTimeout(() => setThemePicker(true), 300); }},
    { label: 'Mein Profil',      icon: '👤', onPress: () => { closeMenu(); router.push('/profile' as any); }},
    { label: 'Athleten-Profil',  icon: '🥇', onPress: () => { closeMenu(); router.push('/athlete-profile' as any); }},
    { label: 'Abzeichen',        icon: '🏆', onPress: () => { closeMenu(); router.push('/achievements' as any); }},
    { label: 'Verlauf',          icon: '📊', onPress: () => { closeMenu(); router.push('/(tabs)/history' as any); }},
    { label: 'Freunde',          icon: '👥', onPress: () => { closeMenu(); router.push('/friends' as any); }},
    { label: 'Fortschrittsfotos', icon: '📸', onPress: () => { closeMenu(); router.push('/progress-photos' as any); }},
  ];

  const cardBase = [s.card, { backgroundColor: colors.card, marginHorizontal: 16, marginBottom: 12, ...theme.shadow }];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 120 }}>
        <Animated.View style={{ opacity: fade }}>

          {/* HEADER */}
          <View style={s.header}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 11, color: textDim, fontWeight: '600', letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 6 }}>
                {new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
              </Text>
              <Text style={{ fontSize: 32, fontWeight: '800', color: textPrimary, letterSpacing: -1, lineHeight: 34 }}>
                {getGreeting()}
              </Text>
              <Text style={{ fontSize: 13, color: textMuted, marginTop: 5, fontWeight: '500' }}>
                Willkommen zurück, {name}
              </Text>
            </View>
            <TouchableOpacity onPress={openMenu} style={[s.iconBtn, { backgroundColor: colors.card, borderColor: cardBorder }]} activeOpacity={0.7}>
              <View style={{ gap: 4, alignItems: 'center' }}>
                <View style={[s.menuLine, { backgroundColor: textPrimary }]} />
                <View style={[s.menuLine, { width: 12, backgroundColor: textPrimary }]} />
                <View style={[s.menuLine, { backgroundColor: textPrimary }]} />
              </View>
            </TouchableOpacity>
          </View>

          {/* MORGEN-CHECK OFFEN */}
          {morningPending && (
            <TouchableOpacity
              onPress={() => setMorningOpen(true)}
              style={[s.card, { backgroundColor: colors.card, marginHorizontal: 16, marginBottom: 12, ...theme.shadow }]}
              activeOpacity={0.7}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: textPrimary }}>Morgen-Check offen</Text>
                  <Text style={{ fontSize: 13, color: textMuted, marginTop: 2 }}>HRV, Stimmung und Tags — unter 20 Sekunden.</Text>
                </View>
                <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                  <Path d="M9 18l6-6-6-6" stroke={textMuted} strokeWidth={2} strokeLinecap="round" />
                </Svg>
              </View>
            </TouchableOpacity>
          )}

          {/* PERFORMANCE SCORE */}
          <View style={cardBase}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
              <Ring value={score} size={100} stroke={7} color={sc} track={isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)'}>
                <View style={{ alignItems: 'center' }}>
                  <Text style={{ fontSize: 26, fontWeight: '800', color: textPrimary, letterSpacing: -1 }}>{score || '—'}</Text>
                  <Text style={{ fontSize: 8, color: textDim, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' }}>Score</Text>
                </View>
              </Ring>
              <View style={{ flex: 1 }}>
                <SectionLabel label="Performance Score" light={isDark} />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: sc }} />
                  <Text style={{ fontSize: 15, fontWeight: '700', color: sc }}>{scoreLabel(score)}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <StatPill label="Schlaf" value={sleepScore ? `${sleepScore}` : '—'} color={sleepScore >= 70 ? '#4ADE80' : sleepScore >= 50 ? '#FBBF24' : textMuted} light={isDark} />
                  <PillDivider light={isDark} />
                  <StatPill label="Energie" value={battLevel ? `${battLevel}%` : '—'} color={battColor} light={isDark} />
                </View>
              </View>
            </View>
          </View>

          {/* SCHLAF */}
          <View style={cardBase}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <SectionLabel label="Schlaf letzte Nacht" light={isDark} />
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginBottom: 6 }}>
                  <Text style={{ fontSize: 40, fontWeight: '800', color: textPrimary, letterSpacing: -1.5, lineHeight: 42 }}>
                    {sleepHours > 0 ? sleepHours.toFixed(1) : '—'}
                  </Text>
                  {sleepHours > 0 && <Text style={{ fontSize: 16, color: textMuted, fontWeight: '600' }}>h</Text>}
                </View>
                <View style={{ flexDirection: 'row', gap: 16, marginTop: 6 }}>
                  <View>
                    <Text style={{ fontSize: 10, color: textDim, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 }}>Schlafen</Text>
                    <Text style={{ fontSize: 14, fontWeight: '700', color: textMuted, marginTop: 2 }}>{bedDisplay}</Text>
                  </View>
                  <View>
                    <Text style={{ fontSize: 10, color: textDim, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 }}>Aufwachen</Text>
                    <Text style={{ fontSize: 14, fontWeight: '700', color: textMuted, marginTop: 2 }}>{wakeDisplay}</Text>
                  </View>
                  {sleep?.deepPct && (
                    <View>
                      <Text style={{ fontSize: 10, color: textDim, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 }}>Tief</Text>
                      <Text style={{ fontSize: 14, fontWeight: '700', color: textMuted, marginTop: 2 }}>{sleep.deepPct}%</Text>
                    </View>
                  )}
                </View>
              </View>
              <Ring value={sleepScore} size={72} stroke={6} color="#818CF8" track={isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)'}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: textPrimary }}>{sleepScore || '—'}</Text>
              </Ring>
            </View>
            {sleepHours > 0 && (
              <View style={{ marginTop: 16 }}>
                <GradientBar pct={(sleepHours / 9) * 100} color="#818CF8" trackColor={isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)'} height={4} />
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                  <Text style={{ fontSize: 9, color: textDim }}>0h</Text>
                  <Text style={{ fontSize: 9, color: textDim }}>Ziel: 8h</Text>
                  <Text style={{ fontSize: 9, color: textDim }}>9h</Text>
                </View>
              </View>
            )}
            <TouchableOpacity onPress={() => router.push('/sleep-details' as any)} style={[s.cardBtn, { borderColor: cardBorder }]} activeOpacity={0.7}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#818CF8' }}>Schlaf-Details</Text>
              <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
                <Path d="M9 18l6-6-6-6" stroke="#818CF8" strokeWidth={2} strokeLinecap="round" />
              </Svg>
            </TouchableOpacity>
          </View>

          {/* ENERGIE */}
          <View style={cardBase}>
            <SectionLabel label="Energie & Body Battery" light={isDark} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginBottom: 10 }}>
                  <Text style={{ fontSize: 40, fontWeight: '800', color: battColor, letterSpacing: -1.5, lineHeight: 42 }}>{battLevel || '—'}</Text>
                  {battLevel > 0 && <Text style={{ fontSize: 16, color: textMuted, fontWeight: '600' }}>%</Text>}
                </View>
                <Text style={{ fontSize: 13, color: textMuted, fontWeight: '500', marginBottom: 14 }}>
                  {battLevel >= 65 ? 'Hoch — bereit für intensives Training' :
                   battLevel >= 35 ? 'Moderat — leichte bis mittlere Belastung' :
                   battLevel > 0  ? 'Niedrig — Erholung empfohlen' :
                   'Noch kein Eintrag heute'}
                </Text>
                <GradientBar pct={battLevel} color={battColor} trackColor={isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)'} height={8} />
              </View>
              <View style={{ alignItems: 'center', gap: 4 }}>
                <View style={{ width: 14, height: 4, backgroundColor: isDark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.15)', borderRadius: 2 }} />
                <View style={{ width: 36, height: 62, borderRadius: 6, borderWidth: 2, borderColor: isDark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.15)', overflow: 'hidden', justifyContent: 'flex-end' }}>
                  <View style={{ height: `${Math.max(battLevel, 4)}%` as any, backgroundColor: battColor, borderRadius: 2 }} />
                </View>
                <Text style={{ fontSize: 10, color: battColor, fontWeight: '700' }}>{battLevel || 0}%</Text>
              </View>
            </View>
            <TouchableOpacity onPress={() => router.push('/battery' as any)} style={[s.cardBtn, { borderColor: cardBorder }]} activeOpacity={0.7}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: battColor !== textDim ? battColor : colors.accent }}>Energie eintragen</Text>
              <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
                <Path d="M9 18l6-6-6-6" stroke={battColor !== textDim ? battColor : colors.accent} strokeWidth={2} strokeLinecap="round" />
              </Svg>
            </TouchableOpacity>
          </View>

          {/* ERNÄHRUNG */}
          <View style={cardBase}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <SectionLabel label="Ernährung heute" light={isDark} />
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginBottom: 6 }}>
                  <Text style={{ fontSize: 36, fontWeight: '800', color: textPrimary, letterSpacing: -1, lineHeight: 38 }}>{kcalEaten || '—'}</Text>
                  {kcalEaten > 0 && <Text style={{ fontSize: 14, color: textMuted, fontWeight: '600' }}>kcal</Text>}
                </View>
                <Text style={{ fontSize: 13, color: textMuted, marginBottom: 14 }}>
                  {kcalGoal > 0 ? `Ziel: ${kcalGoal} kcal · ${kcalPct}% erreicht` : 'Kein Ziel gesetzt'}
                </Text>
              </View>
              <Ring value={kcalPct} size={72} stroke={6} color={colors.accent} track={isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)'}>
                <Text style={{ fontSize: 13, fontWeight: '800', color: textPrimary }}>{kcalPct}%</Text>
              </Ring>
            </View>
            <View style={{ flexDirection: 'row', backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)', borderRadius: 14, padding: 14, marginBottom: 14 }}>
              <StatPill label="Protein" value={nutrition?.protein ? `${nutrition.protein}g` : '—'} color="#4ADE80" light={isDark} />
              <PillDivider light={isDark} />
              <StatPill label="Kohlenhydrate" value={nutrition?.carbs ? `${nutrition.carbs}g` : '—'} color="#60A5FA" light={isDark} />
              <PillDivider light={isDark} />
              <StatPill label="Fett" value={nutrition?.fat ? `${nutrition.fat}g` : '—'} color="#FBBF24" light={isDark} />
            </View>
            <TouchableOpacity onPress={() => router.push('/nutrition' as any)} style={[s.cardBtn, { borderColor: cardBorder }]} activeOpacity={0.7}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>Mahlzeit eintragen</Text>
              <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
                <Path d="M9 18l6-6-6-6" stroke={colors.accent} strokeWidth={2} strokeLinecap="round" />
              </Svg>
            </TouchableOpacity>
          </View>

          {/* TRAININGSBEREITSCHAFT */}
          <View style={cardBase}>
            <SectionLabel label="Trainingsbereitschaft" light={isDark} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 28, fontWeight: '800', color: readiness?.color ?? textPrimary, letterSpacing: -0.5 }}>
                  {readiness?.score ?? '—'}
                </Text>
                <Text style={{ fontSize: 13, fontWeight: '700', color: readiness?.color ?? textMuted, marginTop: 4 }}>{readiness?.label ?? ''}</Text>
                <Text style={{ fontSize: 12, color: textMuted, marginTop: 2 }}>{readiness?.recommendation ?? ''}</Text>
              </View>
              <Ring value={readiness?.score ?? 0} size={72} stroke={6} color={readiness?.color ?? '#4ADE80'} track={isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)'}>
                <Text style={{ fontSize: 13, fontWeight: '800', color: textPrimary }}>{readiness?.score ?? 0}</Text>
              </Ring>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
              {MUSCLES.map(m => {
                const pct = muscles[m]?.level ?? 100;
                const col = pct >= 80 ? '#4ADE80' : pct >= 50 ? '#FBBF24' : '#F87171';
                return (
                  <View key={m} style={{ flexDirection: 'row', alignItems: 'center', gap: 4,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)',
                    borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 }}>
                    <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: col }} />
                    <Text style={{ fontSize: 11, fontWeight: '600', color: textMuted }}>{translateMuscle(m)}</Text>
                  </View>
                );
              })}
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity onPress={() => router.push('/training' as any)} activeOpacity={0.85}
                style={{ flex: 1.4, backgroundColor: colors.accent, borderRadius: 14, padding: 13, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 13, fontWeight: '800', color: '#fff' }}>Training starten</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => router.push('/body' as any)} activeOpacity={0.85}
                style={{ flex: 1, backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)', borderRadius: 14, padding: 13, alignItems: 'center', borderWidth: 1, borderColor: cardBorder }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: textMuted }}>Erholung</Text>
              </TouchableOpacity>
            </View>
          </View>

        </Animated.View>
      </ScrollView>

      {/* SEITENMENÜ */}
      {menuOpen && (
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: menuFade }]}>
          <TouchableOpacity style={StyleSheet.absoluteFill} onPress={closeMenu} activeOpacity={1}>
            <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }} />
          </TouchableOpacity>
          <Animated.View style={[s.menuPanel, { backgroundColor: colors.card, transform: [{ translateX: menuX }] }]}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
              <View style={{ paddingHorizontal: 24, paddingTop: 60, paddingBottom: 24, borderBottomWidth: 1, borderBottomColor: cardBorder }}>
                <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: colors.accent + '25', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                  <Text style={{ fontSize: 22, fontWeight: '700', color: colors.accent }}>{initial}</Text>
                </View>
                <Text style={{ fontSize: 18, fontWeight: '800', color: textPrimary }}>{profile?.name ?? 'Athlet'}</Text>
                <Text style={{ fontSize: 13, color: textMuted, marginTop: 3 }}>{profile?.sport ?? 'Performance Athlete'}</Text>
              </View>
              {menuItems.map(item => (
                <TouchableOpacity key={item.label} onPress={item.onPress} activeOpacity={0.7}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 24, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: cardBorder }}>
                  <Text style={{ fontSize: 20 }}>{item.icon}</Text>
                  <Text style={{ flex: 1, fontSize: 15, fontWeight: '600', color: textPrimary }}>{item.label}</Text>
                  <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
                    <Path d="M9 18l6-6-6-6" stroke={textDim} strokeWidth={2} strokeLinecap="round" />
                  </Svg>
                </TouchableOpacity>
              ))}
              <Text style={{ fontSize: 11, color: textDim, textAlign: 'center', marginTop: 32 }}>Stride · v1.0</Text>
            </ScrollView>
          </Animated.View>
        </Animated.View>
      )}

      {/* ERSCHEINUNGSBILD */}
      <Modal visible={themePicker} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setThemePicker(false)}>
        <View style={{ flex: 1, backgroundColor: colors.bg, padding: 24 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28, marginTop: 8 }}>
            <Text style={{ fontSize: 22, fontWeight: '700', color: textPrimary }}>Erscheinungsbild</Text>
            <TouchableOpacity onPress={() => setThemePicker(false)}>
              <Text style={{ color: colors.accent, fontSize: 16, fontWeight: '600' }}>Fertig</Text>
            </TouchableOpacity>
          </View>
          {THEME_MODES.map(m => (
            <TouchableOpacity key={m.mode} onPress={() => setMode(m.mode)} activeOpacity={0.7}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 16, marginBottom: 8,
                backgroundColor: colors.card, borderWidth: mode === m.mode ? 2 : 1,
                borderColor: mode === m.mode ? colors.accent : cardBorder }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: textPrimary }}>{m.label}</Text>
                <Text style={{ fontSize: 13, color: textMuted, marginTop: 2 }}>{m.description}</Text>
              </View>
              {mode === m.mode && (
                <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>✓</Text>
                </View>
              )}
            </TouchableOpacity>
          ))}
        </View>
      </Modal>

      <MorningSheet
        visible={morningOpen}
        onClose={() => setMorningOpen(false)}
        onSaved={() => { setMorningOpen(false); loadAll(); }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  header:    { paddingTop: 60, paddingHorizontal: 20, paddingBottom: 20, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  card:      { borderRadius: 20, padding: 20 },
  cardBtn:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, marginTop: 4 },
  iconBtn:   { width: 40, height: 40, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  menuLine:  { width: 16, height: 1.5, borderRadius: 1 },
  menuPanel: { position: 'absolute', top: 0, right: 0, bottom: 0, width: '78%', borderLeftWidth: 1, borderLeftColor: 'rgba(0,0,0,0.06)' },
});
