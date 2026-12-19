// app/(tabs)/nutrition.tsx
// Ernährung. Auf constants/design.ts und components/Card.tsx umgestellt.
//
// Unverändert geblieben: alle Berechnungen (Nutrition Score, Makro-/Mikro-/kcal-Score),
// die Gemini-Aufrufe (Foto-Analyse, Mikro-Schätzung, Tagesreport), der
// OpenFoodFacts-Barcode-Abruf und die komplette Speicherung in `nutrition_{datum}`.
//
// Geändert ist nur die Oberfläche: ein Kartenstil, eine Schriftskala, Abstände aus
// `space`. Die drei Makro-Farben (#3A7AC0, #D97706, #BE185D) sind entfallen — Protein,
// Kohlenhydrate und Fett stehen jeweils beschriftet in einer eigenen Zeile, die Farbe
// trug keine zusätzliche Information.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, Dimensions, KeyboardAvoidingView,
  Modal, Platform, ScrollView, StyleSheet, Text,
  TextInput, TouchableOpacity, View,
} from 'react-native';
import Svg, { Circle, Line, Path, Polyline, Text as SvgText } from 'react-native-svg';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { GradientBar } from '../../components/GradientBar';
import { radius, space, statusColors, statusForHigher, type } from '../../constants/design';
import { getFullPalette, useAppTheme } from '../../constants/ThemeContext';
import {
  CalorieStrategy, CalorieStrategyMode, DEFAULT_STRATEGY,
  getEffectiveNutritionGoal, saveCalorieStrategy,
} from '../../utils/nutritionGoal';

const GEMINI_API_KEY = process.env.EXPO_PUBLIC_GEMINI_API_KEY ?? '';
const W = Dimensions.get('window').width;

type Palette = ReturnType<typeof getFullPalette>;

type Macros = { kcal: number; protein: number; carbs: number; fat: number };
type Micros = {
  fiber?: number; sugar?: number; salt?: number; saturatedFat?: number;
  vitaminA?: number; vitaminB6?: number; vitaminC?: number; vitaminD?: number;
  vitaminB12?: number; vitaminE?: number; folate?: number;
  calcium?: number; iron?: number; magnesium?: number; zinc?: number;
  potassium?: number; phosphorus?: number; sodium?: number;
};
type FoodEntry = {
  id: string; time: string; label: string; amount: number; unit: string;
  macros: Macros; micros?: Micros; source: 'barcode' | 'ai' | 'manual';
};
type DayLog = { date: string; entries: FoodEntry[]; goal: Macros; burned: number };
type MealSlot = 'Frühstück' | 'Mittagessen' | 'Abendessen' | 'Snacks';

const MEAL_SLOTS: MealSlot[] = ['Frühstück', 'Mittagessen', 'Abendessen', 'Snacks'];
const DEFAULT_GOAL: Macros = { kcal: 2000, protein: 150, carbs: 250, fat: 70 };
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${GEMINI_API_KEY}`;

// ─── Hilfsfunktionen (unverändert) ────────────────────────────────────────────

function getDateKey(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function getTimeStr() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function formatDateLabel(offset: number) {
  if (offset === 0) return 'Heute';
  if (offset === -1) return 'Gestern';
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
}
function formatDateSub(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
}
function getMealSlot(timeStr: string): MealSlot {
  const h = parseInt(timeStr.split(':')[0]);
  if (h < 10) return 'Frühstück';
  if (h < 14) return 'Mittagessen';
  if (h < 18) return 'Snacks';
  return 'Abendessen';
}
function sumMacros(entries: FoodEntry[]): Macros {
  return entries.reduce((s, e) => ({
    kcal: s.kcal + e.macros.kcal, protein: s.protein + e.macros.protein,
    carbs: s.carbs + e.macros.carbs, fat: s.fat + e.macros.fat,
  }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
}
function sumMicros(entries: FoodEntry[]): Micros {
  const total: Micros = {};
  entries.forEach(e => {
    if (!e.micros) return;
    (Object.keys(e.micros) as (keyof Micros)[]).forEach(k => {
      const v = e.micros![k];
      if (v !== undefined) total[k] = (total[k] || 0) + v;
    });
  });
  return total;
}

const MICRO_REFS: Record<string, number> = {
  fiber: 30, sugar: 50, salt: 6, saturatedFat: 20, vitaminA: 800,
  vitaminB6: 1.4, vitaminB12: 2.4, vitaminC: 80, vitaminD: 20, vitaminE: 12,
  folate: 200, calcium: 1000, iron: 14, magnesium: 375, zinc: 10,
  potassium: 2000, phosphorus: 700, sodium: 2300,
};

// Symmetrische Abweichungs-Bestrafung wie calcKcalScore, statt bei 100% zu deckeln — sonst
// bekommt z.B. das Doppelte des Kohlenhydrat-/Fett-Ziels denselben (vollen) Teil-Score wie exakt
// das Ziel, und massives Überessen bleibt im Makro-Anteil des Nutrition Scores unsichtbar.
function macroComponentScore(actual: number, goal: number): number {
  if (goal <= 0) return 0;
  const dev = Math.abs(actual - goal) / goal * 100;
  return Math.max(0, 100 - dev * 2);
}
function calcMacroScore(entries: FoodEntry[], goal: Macros): number {
  if (entries.length === 0) return 0;
  const tot = sumMacros(entries);
  const prot = macroComponentScore(tot.protein, goal.protein);
  const carb = macroComponentScore(tot.carbs, goal.carbs);
  const fat = macroComponentScore(tot.fat, goal.fat);
  return Math.round(prot * 0.5 + carb * 0.25 + fat * 0.25);
}
function calcMicroScore(entries: FoodEntry[]): number {
  if (entries.length === 0) return 0;
  const micros = sumMicros(entries);
  const keys = Object.keys(MICRO_REFS);
  const scores = keys.map(k => {
    const v = (micros as any)[k] || 0;
    return Math.min(100, (v / MICRO_REFS[k]) * 100);
  });
  return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
}
function calcKcalScore(entries: FoodEntry[], adjustedGoal: number): number {
  if (entries.length === 0 || adjustedGoal === 0) return 0;
  const tot = sumMacros(entries);
  const dev = Math.abs(tot.kcal - adjustedGoal) / adjustedGoal * 100;
  return Math.max(0, Math.round(100 - dev * 2));
}
function calcNutritionScore(entries: FoodEntry[], goal: Macros, burned: number): number {
  const adjustedGoal = goal.kcal + burned;
  const kcal = calcKcalScore(entries, adjustedGoal);
  const macro = calcMacroScore(entries, goal);
  const micro = calcMicroScore(entries);
  return Math.round(kcal * 0.30 + macro * 0.40 + micro * 0.30);
}

/** Einordnung eines Scores über die drei Statusfarben. Schwellen wie bisher. */
function scoreColor(score: number, isDark: boolean): string {
  return statusForHigher(score, 60, 40, isDark);
}

// ─── Gemini / OpenFoodFacts (unverändert) ─────────────────────────────────────

async function analyzeWithAI(base64: string, extraContext?: string): Promise<Partial<FoodEntry> | null> {
  if (!GEMINI_API_KEY) {
    throw new Error('Gemini API-Key fehlt (EXPO_PUBLIC_GEMINI_API_KEY in .env.local).');
  }
  const contextLine = extraContext?.trim()
    ? `\n\nAdditional context from the user (hidden ingredients, side dishes, corrections, etc.) — take this into account: ${extraContext.trim()}`
    : '';
  const response = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        parts: [
          { inline_data: { mime_type: 'image/jpeg', data: base64 } },
          {
            text: `You are a nutrition expert. Analyze this meal carefully.
Identify all visible ingredients and estimate the nutritional values as accurately as possible.${contextLine}
Reply ONLY with valid JSON, no Markdown:
{
  "label": "Meal name",
  "ingredients": "all visible ingredients",
  "amount": 400,
  "unit": "g",
  "kcal": 650,
  "protein": 35,
  "carbs": 70,
  "fat": 18,
  "fiber": 4,
  "sugar": 8,
  "salt": 1.5,
  "saturatedFat": 5,
  "vitaminA": 120,
  "vitaminB6": 0.4,
  "vitaminB12": 1.2,
  "vitaminC": 15,
  "vitaminD": 1.5,
  "vitaminE": 2,
  "folate": 40,
  "calcium": 80,
  "iron": 3,
  "magnesium": 45,
  "zinc": 3,
  "potassium": 450,
  "phosphorus": 200,
  "sodium": 600
}` },
        ],
      }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 4096 },
    }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error?.message || `Gemini API Fehler (HTTP ${response.status})`);
  }
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!text) {
    const blockReason = data?.promptFeedback?.blockReason;
    throw new Error(blockReason ? `Von der KI blockiert: ${blockReason}` : 'Keine Antwort von der KI erhalten.');
  }
  const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  const p = JSON.parse(cleaned);
  return {
    label: p.label || 'KI-Analyse', amount: p.amount || 100, unit: p.unit || 'g', source: 'ai',
    macros: { kcal: p.kcal || 0, protein: p.protein || 0, carbs: p.carbs || 0, fat: p.fat || 0 },
    micros: {
      fiber: p.fiber || undefined, sugar: p.sugar || undefined, salt: p.salt || undefined,
      saturatedFat: p.saturatedFat || undefined, vitaminA: p.vitaminA || undefined,
      vitaminB6: p.vitaminB6 || undefined, vitaminB12: p.vitaminB12 || undefined,
      vitaminC: p.vitaminC || undefined, vitaminD: p.vitaminD || undefined,
      vitaminE: p.vitaminE || undefined, folate: p.folate || undefined,
      calcium: p.calcium || undefined, iron: p.iron || undefined,
      magnesium: p.magnesium || undefined, zinc: p.zinc || undefined,
      potassium: p.potassium || undefined, phosphorus: p.phosphorus || undefined,
      sodium: p.sodium || undefined,
    },
  };
}

/** Schätzt Mikronährstoffe per Gemini (Produktname + Makros → Werte), falls OpenFoodFacts keine liefert. */
async function estimateMicrosWithAI(productName: string, macros: Macros): Promise<Micros | null> {
  if (!GEMINI_API_KEY) return null;
  try {
    const prompt = `You are a nutrition expert. Estimate realistic micronutrient values for this food product based on its name and known macronutrients (values per the given amount, not necessarily per 100g).
Product: ${productName}
Macros: ${Math.round(macros.kcal)} kcal, ${Math.round(macros.protein)}g protein, ${Math.round(macros.carbs)}g carbs, ${Math.round(macros.fat)}g fat
Reply ONLY with valid JSON, no Markdown, no explanation. Use 0 for negligible/unknown values:
{"fiber":0,"sugar":0,"salt":0,"saturatedFat":0,"vitaminA":0,"vitaminB6":0,"vitaminB12":0,"vitaminC":0,"vitaminD":0,"vitaminE":0,"folate":0,"calcium":0,"iron":0,"magnesium":0,"zinc":0,"potassium":0,"phosphorus":0,"sodium":0}`;
    const response = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 512 },
      }),
    });
    const data = await response.json();
    if (!response.ok) return null;
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!text) return null;
    const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const p = JSON.parse(cleaned);
    const micros: Micros = {};
    (Object.keys(p) as (keyof Micros)[]).forEach(k => {
      const v = p[k];
      if (typeof v === 'number' && v > 0) micros[k] = v;
    });
    return Object.keys(micros).length ? micros : null;
  } catch {
    return null;
  }
}

async function generateDayReport(entries: FoodEntry[], goal: Macros): Promise<string | null> {
  try {
    const totals = sumMacros(entries);
    const micros = sumMicros(entries);
    const prompt = `Du bist ein Ernährungscoach. Analysiere diesen Ernährungstag und schreibe einen kurzen, motivierenden Report auf Deutsch.

Gegessen heute:
${entries.map(e => `- ${e.label}: ${e.macros.kcal} kcal, ${e.macros.protein}g Protein`).join('\n')}

Gesamte Makros: ${Math.round(totals.kcal)} kcal, ${Math.round(totals.protein)}g Protein, ${Math.round(totals.carbs)}g KH, ${Math.round(totals.fat)}g Fett
Ziel: ${goal.kcal} kcal, ${goal.protein}g Protein

Mikronährstoffe (% des Tagesbedarfs):
- Magnesium: ${Math.round(((micros.magnesium || 0) / 375) * 100)}%
- Vitamin C: ${Math.round(((micros.vitaminC || 0) / 80) * 100)}%
- Calcium: ${Math.round(((micros.calcium || 0) / 1000) * 100)}%
- Eisen: ${Math.round(((micros.iron || 0) / 14) * 100)}%
- Vitamin D: ${Math.round(((micros.vitaminD || 0) / 20) * 100)}%
- Zink: ${Math.round(((micros.zinc || 0) / 10) * 100)}%

Schreibe einen Report mit:
1. Kurze Bewertung des Tages (1-2 Sätze)
2. Was gut war
3. Was fehlt — mit konkreten Lebensmittelempfehlungen und warum es wichtig ist
4. Ein motivierender Abschlusssatz

Halte es kurz, direkt und hilfreich. Maximal 200 Wörter.`;

    const response = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 512 },
      }),
    });
    const data = await response.json();
    if (!response.ok) {
      console.warn('generateDayReport failed:', data?.error?.message || response.status);
      return null;
    }
    return data.candidates?.[0]?.content?.parts?.[0]?.text || null;
  } catch (e) {
    console.warn('generateDayReport error:', e);
    return null;
  }
}

// ─── Barcode-Scanner ──────────────────────────────────────────────────────────

function BarcodeScanner({ onResult, onClose }: { onResult: (f: Partial<FoodEntry>) => void; onClose: () => void }) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [loading, setLoading] = useState(false);
  const ref = useRef(false);

  async function handleBarcode({ data }: { data: string }) {
    if (ref.current) return;
    ref.current = true; setScanned(true); setLoading(true);
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 15000);
      const r = await fetch(
        `https://world.openfoodfacts.org/api/v2/product/${data}?fields=product_name,nutriments,brands,ingredients_text`,
        { headers: { 'User-Agent': 'StrideApp/1.0' }, signal: ctrl.signal },
      );
      clearTimeout(to);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const json = await r.json();
      if (json.status !== 1 || !json.product) {
        Alert.alert('Nicht gefunden', 'Für diesen Barcode gibt es keinen Eintrag. Trag das Produkt von Hand ein.', [
          { text: 'OK', onPress: () => { ref.current = false; setScanned(false); setLoading(false); } },
        ]);
        return;
      }
      const p = json.product, n = p.nutriments || {};
      const v = (k: string) => {
        const val = n[`${k}_100g`] ?? n[`${k}_value`] ?? n[k];
        return val !== undefined ? Math.round(parseFloat(String(val)) * 10) / 10 : 0;
      };
      const kcal = v('energy-kcal') || Math.round(v('energy') / 4.184);
      const name = [p.brands, p.product_name].filter(Boolean).join(' – ') || 'Unbekannt';
      const offMacros = { kcal, protein: v('proteins'), carbs: v('carbohydrates'), fat: v('fat') };
      let micros: Micros = {
        fiber: v('fiber') || undefined, sugar: v('sugars') || undefined,
        salt: v('salt') || undefined, saturatedFat: v('saturated-fat') || undefined,
        calcium: v('calcium') || undefined, iron: v('iron') || undefined,
        magnesium: v('magnesium') || undefined, zinc: v('zinc') || undefined,
        potassium: v('potassium') || undefined, sodium: v('sodium') || undefined,
        vitaminC: v('vitamin-c') || undefined, vitaminD: v('vitamin-d') || undefined,
      };
      const knownMicroCount = Object.values(micros).filter(val => val !== undefined).length;
      if (knownMicroCount < 3) {
        // OpenFoodFacts liefert kaum Mikronährstoffe — Gemini anhand von Produktname + Makros schätzen lassen.
        const estimated = await estimateMicrosWithAI(name, offMacros);
        if (estimated) micros = { ...estimated, ...micros }; // echte OFF-Werte haben Vorrang vor KI-Schätzung
      }
      onResult({ label: name, unit: 'g', source: 'barcode', macros: offMacros, micros });
    } catch (e: any) {
      Alert.alert(
        'Fehler',
        e?.name === 'AbortError' ? 'Zeitüberschreitung beim Abruf.' : 'Netzwerkfehler beim Abruf.',
        [
          { text: 'Abbrechen', style: 'cancel', onPress: () => { ref.current = false; setScanned(false); setLoading(false); } },
          { text: 'Erneut versuchen', onPress: () => { ref.current = false; setScanned(false); handleBarcode({ data }); } },
        ],
      );
    }
    setLoading(false);
  }

  if (!permission) {
    return <View style={s.center}><ActivityIndicator color={theme.blue} /></View>;
  }
  if (!permission.granted) {
    return (
      <View style={s.center}>
        <EmptyState
          title="Kamera-Zugriff nötig"
          description="Zum Scannen von Barcodes braucht Stride Zugriff auf die Kamera."
          actionLabel="Zugriff erlauben"
          onAction={requestPermission}
        />
        <TouchableOpacity onPress={onClose} style={s.textBtn} activeOpacity={0.7}>
          <Text style={s.textBtnLabel}>Abbrechen</Text>
        </TouchableOpacity>
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView
        style={{ flex: 1 }}
        facing="back"
        onBarcodeScanned={scanned ? undefined : handleBarcode}
        barcodeScannerSettings={{ barcodeTypes: ['ean8', 'ean13', 'upc_a', 'upc_e'] }}
      />
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={s.scanOverlay}>
          <View style={s.scanFrame} />
          <Text style={s.scanHint}>Barcode in den Rahmen halten</Text>
        </View>
      </View>
      {loading && (
        <View style={[StyleSheet.absoluteFill, s.scanLoading]}>
          <ActivityIndicator size="large" color="#fff" />
          <Text style={s.scanLoadingText}>Wird geladen …</Text>
        </View>
      )}
      <TouchableOpacity style={s.scanClose} onPress={onClose} activeOpacity={0.8}>
        <Text style={s.scanCloseText}>Schliessen</Text>
      </TouchableOpacity>
    </View>
  );
}

// ─── Sheets und Modals ────────────────────────────────────────────────────────

function AddOptionsSheet({ onBarcode, onCamera, onGallery, onManual, onClose, loading }: {
  onBarcode: () => void; onCamera: () => void; onGallery: () => void;
  onManual: () => void; onClose: () => void; loading: boolean;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);

  const options = [
    { label: 'Barcode scannen', sub: 'Verpacktes Produkt', onPress: onBarcode, ai: false },
    { label: 'Manuell eintragen', sub: 'Kalorien und Makros selbst eingeben', onPress: onManual, ai: false },
    { label: 'Foto aufnehmen', sub: 'Mahlzeit von der KI schätzen lassen', onPress: onCamera, ai: true },
    { label: 'Foto aus der Galerie', sub: 'Vorhandenes Bild analysieren', onPress: onGallery, ai: true },
  ];

  return (
    <View style={s.sheetOverlay}>
      <TouchableOpacity style={{ flex: 1 }} onPress={onClose} activeOpacity={1} />
      <View style={s.sheet}>
        <View style={s.grabber} />
        <Text style={s.sheetTitle}>Eintrag hinzufügen</Text>
        {options.map((o, i, arr) => (
          <TouchableOpacity
            key={o.label}
            style={[s.optionRow, i < arr.length - 1 && s.rowDivider]}
            onPress={o.onPress}
            disabled={loading && o.ai}
            activeOpacity={0.7}
          >
            <View style={{ flex: 1 }}>
              <Text style={s.optionLabel}>{o.label}</Text>
              <Text style={s.optionSub}>{o.sub}</Text>
            </View>
            {loading && o.ai
              ? <ActivityIndicator size="small" color={theme.textSecondary} />
              : <Chevron color={theme.textTertiary} />}
          </TouchableOpacity>
        ))}
        <TouchableOpacity onPress={onClose} style={s.textBtn} activeOpacity={0.7}>
          <Text style={s.textBtnLabel}>Abbrechen</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function AIContextModal({ onSubmit, onClose }: { onSubmit: (context: string) => void; onClose: () => void }) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);
  const [context, setContext] = useState('');

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
        <View style={s.sheet}>
          <View style={s.grabber} />
          <Text style={s.sheetTitle}>Was ist auf dem Foto?</Text>
          <Text style={s.sheetBody}>
            Optional. Versteckte Zutaten, Beilagen oder die Portionsgrösse helfen der KI bei
            einer genaueren Schätzung.
          </Text>
          <TextInput
            style={[s.input, { minHeight: 80, textAlignVertical: 'top', marginTop: space.md }]}
            value={context}
            onChangeText={setContext}
            multiline
            autoFocus
            placeholder="z. B. mit Olivenöl, etwa 400 g, extra Käse"
            placeholderTextColor={theme.textTertiary}
          />
          <TouchableOpacity style={s.primaryBtn} onPress={() => onSubmit(context.trim())} activeOpacity={0.85}>
            <Text style={s.primaryBtnText}>Analysieren</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.textBtn} onPress={() => onSubmit('')} activeOpacity={0.7}>
            <Text style={s.textBtnLabel}>Ohne Angabe analysieren</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function AddEntryModal({ prefill, onSave, onClose }: {
  prefill?: Partial<FoodEntry>; onSave: (e: FoodEntry) => void; onClose: () => void;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);
  const [label, setLabel] = useState(prefill?.label || '');
  const [amount, setAmount] = useState(String(prefill?.amount || 100));
  const [kcal, setKcal] = useState(String(Math.round(prefill?.macros?.kcal || 0) || ''));
  const [protein, setProtein] = useState(String(prefill?.macros?.protein || ''));
  const [carbs, setCarbs] = useState(String(prefill?.macros?.carbs || ''));
  const [fat, setFat] = useState(String(prefill?.macros?.fat || ''));
  const [showMicros, setShowMicros] = useState(false);
  const [fiber, setFiber] = useState('');
  const [sugar, setSugar] = useState('');
  const [salt, setSalt] = useState('');
  const [vitC, setVitC] = useState('');
  const [calcium, setCalcium] = useState('');
  const [iron, setIron] = useState('');
  const [magnesium, setMagnesium] = useState('');
  const base = prefill?.amount || 100;

  function scale(v: number) {
    const a = parseFloat(amount) || 100;
    return Math.round((v / base) * a * 10) / 10;
  }

  function save() {
    if (!label.trim()) { Alert.alert('Name fehlt', 'Bitte trag einen Namen ein.'); return; }
    const amt = parseFloat(amount) || 100;
    const entry: FoodEntry = {
      id: Date.now().toString(), time: getTimeStr(), label: label.trim(), amount: amt,
      unit: prefill?.unit || 'g', source: prefill?.source || 'manual',
      macros: prefill
        ? { kcal: scale(prefill.macros?.kcal || 0), protein: scale(prefill.macros?.protein || 0), carbs: scale(prefill.macros?.carbs || 0), fat: scale(prefill.macros?.fat || 0) }
        : { kcal: parseFloat(kcal) || 0, protein: parseFloat(protein) || 0, carbs: parseFloat(carbs) || 0, fat: parseFloat(fat) || 0 },
      micros: prefill?.micros || (fiber || sugar || salt || vitC || calcium
        ? {
            fiber: parseFloat(fiber) || undefined, sugar: parseFloat(sugar) || undefined,
            salt: parseFloat(salt) || undefined, vitaminC: parseFloat(vitC) || undefined,
            calcium: parseFloat(calcium) || undefined, iron: parseFloat(iron) || undefined,
            magnesium: parseFloat(magnesium) || undefined,
          }
        : undefined),
    };
    onSave(entry);
  }

  const sourceLabel = prefill?.source === 'barcode' ? 'Barcode'
    : prefill?.source === 'ai' ? 'KI-Analyse'
    : 'Manuell';

  const scaledMacros = [
    { label: 'kcal', value: scale(prefill?.macros?.kcal || 0) },
    { label: 'Protein', value: scale(prefill?.macros?.protein || 0) },
    { label: 'Kohlenhydrate', value: scale(prefill?.macros?.carbs || 0) },
    { label: 'Fett', value: scale(prefill?.macros?.fat || 0) },
  ];

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end' }}>
      <ScrollView style={s.sheetScroll} contentContainerStyle={s.sheetScrollContent} keyboardShouldPersistTaps="handled">
        <View style={s.grabber} />
        <View style={s.sheetHead}>
          <Text style={s.sheetTitle}>{sourceLabel}</Text>
          <TouchableOpacity onPress={onClose} style={s.closeBtn} activeOpacity={0.7}>
            <Text style={s.closeBtnText}>Abbrechen</Text>
          </TouchableOpacity>
        </View>

        <Text style={s.fieldLabel}>Name</Text>
        <TextInput
          style={s.input} value={label} onChangeText={setLabel}
          placeholder="z. B. Haferflocken" placeholderTextColor={theme.textTertiary}
        />

        <Text style={[s.fieldLabel, { marginTop: space.lg }]}>Menge in {prefill?.unit || 'g'}</Text>
        <TextInput
          style={s.input} value={amount} onChangeText={setAmount}
          keyboardType="numeric" placeholderTextColor={theme.textTertiary}
        />

        {prefill ? (
          <Card tone="flat" style={{ marginTop: space.lg }}>
            <Text style={s.fieldLabel}>Nährwerte für {amount || 100}{prefill.unit || 'g'}</Text>
            {scaledMacros.map((m, i, arr) => (
              <View key={m.label} style={[s.macroRow, i < arr.length - 1 && s.rowDivider]}>
                <Text style={s.macroLabel}>{m.label}</Text>
                <Text style={s.macroValue}>{m.value}</Text>
              </View>
            ))}
          </Card>
        ) : (
          <View style={{ marginTop: space.lg, gap: space.md }}>
            <View style={s.fieldRow}>
              <View style={{ flex: 1 }}>
                <Text style={s.fieldLabel}>kcal</Text>
                <TextInput style={s.input} value={kcal} onChangeText={setKcal} keyboardType="numeric" placeholder="0" placeholderTextColor={theme.textTertiary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.fieldLabel}>Protein in g</Text>
                <TextInput style={s.input} value={protein} onChangeText={setProtein} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={theme.textTertiary} />
              </View>
            </View>
            <View style={s.fieldRow}>
              <View style={{ flex: 1 }}>
                <Text style={s.fieldLabel}>Kohlenhydrate in g</Text>
                <TextInput style={s.input} value={carbs} onChangeText={setCarbs} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={theme.textTertiary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.fieldLabel}>Fett in g</Text>
                <TextInput style={s.input} value={fat} onChangeText={setFat} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={theme.textTertiary} />
              </View>
            </View>

            <TouchableOpacity onPress={() => setShowMicros(v => !v)} activeOpacity={0.7}>
              <Text style={s.link}>
                {showMicros ? 'Mikronährstoffe ausblenden' : 'Mikronährstoffe hinzufügen'}
              </Text>
            </TouchableOpacity>

            {showMicros && (
              <View style={{ gap: space.md }}>
                <View style={s.fieldRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fieldLabel}>Ballaststoffe in g</Text>
                    <TextInput style={s.input} value={fiber} onChangeText={setFiber} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={theme.textTertiary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fieldLabel}>Zucker in g</Text>
                    <TextInput style={s.input} value={sugar} onChangeText={setSugar} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={theme.textTertiary} />
                  </View>
                </View>
                <View style={s.fieldRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fieldLabel}>Salz in g</Text>
                    <TextInput style={s.input} value={salt} onChangeText={setSalt} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={theme.textTertiary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fieldLabel}>Vitamin C in mg</Text>
                    <TextInput style={s.input} value={vitC} onChangeText={setVitC} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={theme.textTertiary} />
                  </View>
                </View>
                <View style={s.fieldRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fieldLabel}>Calcium in mg</Text>
                    <TextInput style={s.input} value={calcium} onChangeText={setCalcium} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={theme.textTertiary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fieldLabel}>Eisen in mg</Text>
                    <TextInput style={s.input} value={iron} onChangeText={setIron} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={theme.textTertiary} />
                  </View>
                </View>
                <View>
                  <Text style={s.fieldLabel}>Magnesium in mg</Text>
                  <TextInput style={s.input} value={magnesium} onChangeText={setMagnesium} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={theme.textTertiary} />
                </View>
              </View>
            )}
          </View>
        )}

        <TouchableOpacity style={s.primaryBtn} onPress={save} activeOpacity={0.85}>
          <Text style={s.primaryBtnText}>Hinzufügen</Text>
        </TouchableOpacity>
        <View style={{ height: space.xl }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function GoalsModal({ goals, strategy, burned, onSave, onSaveStrategy, onClose }: {
  goals: Macros; strategy: CalorieStrategy; burned: number | null;
  onSave: (g: Macros) => void; onSaveStrategy: (s: CalorieStrategy) => void; onClose: () => void;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);
  const [kcal, setKcal] = useState(String(goals.kcal));
  const [protein, setProtein] = useState(String(goals.protein));
  const [carbs, setCarbs] = useState(String(goals.carbs));
  const [fat, setFat] = useState(String(goals.fat));
  const [mode, setMode] = useState<CalorieStrategyMode>(strategy.mode);
  const [offsetMag, setOffsetMag] = useState(Math.abs(strategy.offset) || 300);

  const isAuto = mode !== 'manual';
  const offsetSigned = mode === 'bulk' ? offsetMag : mode === 'cut' ? -offsetMag : 0;
  const previewKcal = burned !== null ? Math.max(1200, burned + offsetSigned) : null;

  const MODES: { key: CalorieStrategyMode; label: string }[] = [
    { key: 'bulk', label: 'Zunehmen' },
    { key: 'maintain', label: 'Halten' },
    { key: 'cut', label: 'Abnehmen' },
    { key: 'manual', label: 'Manuell' },
  ];

  function save() {
    onSaveStrategy({ mode, offset: offsetSigned });
    const finalKcal = isAuto && previewKcal !== null ? previewKcal : (parseFloat(kcal) || 2000);
    onSave({ kcal: finalKcal, protein: parseFloat(protein) || 150, carbs: parseFloat(carbs) || 250, fat: parseFloat(fat) || 70 });
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end' }}>
      <ScrollView style={s.sheetScroll} contentContainerStyle={s.sheetScrollContent} keyboardShouldPersistTaps="handled">
        <View style={s.grabber} />
        <View style={s.sheetHead}>
          <Text style={s.sheetTitle}>Tagesziele</Text>
          <TouchableOpacity onPress={onClose} style={s.closeBtn} activeOpacity={0.7}>
            <Text style={s.closeBtnText}>Abbrechen</Text>
          </TouchableOpacity>
        </View>

        <Text style={s.fieldLabel}>Kalorienstrategie</Text>
        <View style={s.chipGrid}>
          {MODES.map(m => (
            <TouchableOpacity
              key={m.key}
              onPress={() => setMode(m.key)}
              activeOpacity={0.7}
              style={[s.chip, mode === m.key && s.chipActive]}
            >
              <Text style={[s.chipText, mode === m.key && s.chipTextActive]}>{m.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {(mode === 'bulk' || mode === 'cut') && (
          <View style={[s.fieldRow, { marginTop: space.md }]}>
            {[300, 500].map(v => (
              <TouchableOpacity
                key={v}
                onPress={() => setOffsetMag(v)}
                activeOpacity={0.7}
                style={[s.offsetBtn, offsetMag === v && s.offsetBtnActive]}
              >
                <Text style={[s.offsetText, offsetMag === v && s.offsetTextActive]}>
                  {mode === 'bulk' ? '+' : '−'}{v} kcal
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {isAuto && (
          <Card tone="flat" style={{ marginTop: space.lg }}>
            {burned !== null ? (
              <>
                <Text style={s.fieldLabel}>
                  Heute verbrannt: {burned} kcal
                  {offsetSigned !== 0 ? (offsetSigned > 0 ? ` plus ${offsetSigned}` : ` minus ${Math.abs(offsetSigned)}`) : ''}
                </Text>
                <Text style={s.goalPreview}>{previewKcal} kcal</Text>
              </>
            ) : (
              <Text style={s.sheetBody}>
                Für heute liegen noch keine Apple-Health-Daten vor. Bis dahin gilt der manuelle
                Wert unten.
              </Text>
            )}
          </Card>
        )}

        {(!isAuto || burned === null) && (
          <View style={{ marginTop: space.lg }}>
            <Text style={s.fieldLabel}>Kalorien in kcal</Text>
            <TextInput style={s.input} value={kcal} onChangeText={setKcal} keyboardType="numeric" placeholderTextColor={theme.textTertiary} />
          </View>
        )}

        {[
          { label: 'Protein in g', value: protein, set: setProtein },
          { label: 'Kohlenhydrate in g', value: carbs, set: setCarbs },
          { label: 'Fett in g', value: fat, set: setFat },
        ].map(f => (
          <View key={f.label} style={{ marginTop: space.lg }}>
            <Text style={s.fieldLabel}>{f.label}</Text>
            <TextInput style={s.input} value={f.value} onChangeText={f.set} keyboardType="numeric" placeholderTextColor={theme.textTertiary} />
          </View>
        ))}

        <TouchableOpacity style={s.primaryBtn} onPress={save} activeOpacity={0.85}>
          <Text style={s.primaryBtnText}>Speichern</Text>
        </TouchableOpacity>
        <View style={{ height: space.lg }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function MealDetailModal({ meal, entries, onDelete, onClose, onAdd }: {
  meal: MealSlot; entries: FoodEntry[]; onDelete: (id: string) => void; onClose: () => void; onAdd: () => void;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);
  const totals = sumMacros(entries);

  const totalRows = [
    { label: 'kcal', value: Math.round(totals.kcal) },
    { label: 'Protein', value: `${Math.round(totals.protein)} g` },
    { label: 'Kohlenhydrate', value: `${Math.round(totals.carbs)} g` },
    { label: 'Fett', value: `${Math.round(totals.fat)} g` },
  ];

  return (
    <Modal visible animationType="slide">
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={s.modalHeader}>
          <TouchableOpacity style={s.navBtn} onPress={onClose} activeOpacity={0.7}>
            <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
              <Path d="M15 18l-6-6 6-6" stroke={theme.textPrimary} strokeWidth={2.2} strokeLinecap="round" />
            </Svg>
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={s.caption}>Mahlzeit</Text>
            <Text style={s.modalTitle}>{meal}</Text>
          </View>
          <TouchableOpacity onPress={onAdd} style={s.addBtn} activeOpacity={0.8}>
            <Text style={s.addBtnText}>Hinzufügen</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={s.modalContent}>
          {entries.length === 0 ? (
            <EmptyState
              title="Noch nichts eingetragen"
              description="Scanne einen Barcode, fotografiere die Mahlzeit oder trag Kalorien und Makros von Hand ein."
              actionLabel="Eintrag hinzufügen"
              onAction={onAdd}
            />
          ) : (
            <>
              <Card padding="none" style={{ marginBottom: space.lg }}>
                {totalRows.map((row, i, arr) => (
                  <View key={row.label} style={[s.row, i < arr.length - 1 && s.rowDivider]}>
                    <Text style={s.rowLabel}>{row.label}</Text>
                    <Text style={s.rowValue}>{row.value}</Text>
                  </View>
                ))}
              </Card>

              <Card padding="none">
                {entries.map((entry, i, arr) => (
                  <View key={entry.id} style={[s.row, i < arr.length - 1 && s.rowDivider]}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.rowLabel}>{entry.label}</Text>
                      <Text style={s.rowSub}>{entry.amount}{entry.unit} · {entry.time}</Text>
                    </View>
                    <Text style={s.rowValue}>{Math.round(entry.macros.kcal)} kcal</Text>
                    <TouchableOpacity onPress={() => onDelete(entry.id)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
                        <Path d="M18 6L6 18M6 6L18 18" stroke={theme.textTertiary} strokeWidth={2} strokeLinecap="round" />
                      </Svg>
                    </TouchableOpacity>
                  </View>
                ))}
              </Card>
            </>
          )}
          <View style={{ height: space.xxl * 2 }} />
        </ScrollView>
      </View>
    </Modal>
  );
}

function MacroDetailModal({ entries, goal, onClose }: { entries: FoodEntry[]; goal: Macros; onClose: () => void }) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);
  const tot = sumMacros(entries);

  const items = [
    { label: 'Protein', value: tot.protein, goal: goal.protein },
    { label: 'Kohlenhydrate', value: tot.carbs, goal: goal.carbs },
    { label: 'Fett', value: tot.fat, goal: goal.fat },
  ];

  return (
    <Modal visible animationType="slide">
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={s.modalHeader}>
          <TouchableOpacity style={s.navBtn} onPress={onClose} activeOpacity={0.7}>
            <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
              <Path d="M15 18l-6-6 6-6" stroke={theme.textPrimary} strokeWidth={2.2} strokeLinecap="round" />
            </Svg>
          </TouchableOpacity>
          <View>
            <Text style={s.caption}>Details</Text>
            <Text style={s.modalTitle}>Makros</Text>
          </View>
        </View>

        <ScrollView contentContainerStyle={s.modalContent}>
          {entries.length === 0 ? (
            <EmptyState
              title="Noch nichts eingetragen"
              description="Sobald Mahlzeiten erfasst sind, siehst du hier, wie weit du bei Protein, Kohlenhydraten und Fett bist."
            />
          ) : (
            items.map(item => {
              const pct = Math.min(100, item.goal > 0 ? (item.value / item.goal) * 100 : 0);
              return (
                <Card key={item.label} style={{ marginBottom: space.sm }}>
                  <View style={s.macroHead}>
                    <Text style={s.macroTitle}>{item.label}</Text>
                    <Text style={s.macroAmount}>
                      {Math.round(item.value)} g <Text style={s.rowSub}>von {item.goal} g</Text>
                    </Text>
                  </View>
                  <GradientBar pct={pct} color={theme.blue} trackColor={theme.cardSecondary} height={6} />
                  <Text style={s.rowSub}>{Math.round(pct)} % erreicht</Text>
                </Card>
              );
            })
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const MICROS_TABLE = [
  { section: 'Basis', items: [
    { l: 'Ballaststoffe', k: 'fiber', u: 'g', ref: 30 },
    { l: 'Zucker', k: 'sugar', u: 'g', ref: 50 },
    { l: 'Salz', k: 'salt', u: 'g', ref: 6 },
    { l: 'Gesättigte Fette', k: 'saturatedFat', u: 'g', ref: 20 },
  ] },
  { section: 'Vitamine', items: [
    { l: 'Vitamin A', k: 'vitaminA', u: 'μg', ref: 800 },
    { l: 'Vitamin B6', k: 'vitaminB6', u: 'mg', ref: 1.4 },
    { l: 'Vitamin B12', k: 'vitaminB12', u: 'μg', ref: 2.4 },
    { l: 'Vitamin C', k: 'vitaminC', u: 'mg', ref: 80 },
    { l: 'Vitamin D', k: 'vitaminD', u: 'μg', ref: 20 },
    { l: 'Vitamin E', k: 'vitaminE', u: 'mg', ref: 12 },
    { l: 'Folsäure', k: 'folate', u: 'μg', ref: 200 },
  ] },
  { section: 'Mineralstoffe', items: [
    { l: 'Calcium', k: 'calcium', u: 'mg', ref: 1000 },
    { l: 'Eisen', k: 'iron', u: 'mg', ref: 14 },
    { l: 'Magnesium', k: 'magnesium', u: 'mg', ref: 375 },
    { l: 'Zink', k: 'zinc', u: 'mg', ref: 10 },
    { l: 'Kalium', k: 'potassium', u: 'mg', ref: 2000 },
    { l: 'Phosphor', k: 'phosphorus', u: 'mg', ref: 700 },
    { l: 'Natrium', k: 'sodium', u: 'mg', ref: 2300 },
  ] },
];

function MicroDetailModal({ entries, onClose }: { entries: FoodEntry[]; onClose: () => void }) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const status = statusColors(colors.isDark);
  const s = styles(theme);
  const micros = sumMicros(entries);

  return (
    <Modal visible animationType="slide">
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={s.modalHeader}>
          <TouchableOpacity style={s.navBtn} onPress={onClose} activeOpacity={0.7}>
            <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
              <Path d="M15 18l-6-6 6-6" stroke={theme.textPrimary} strokeWidth={2.2} strokeLinecap="round" />
            </Svg>
          </TouchableOpacity>
          <View>
            <Text style={s.caption}>Details</Text>
            <Text style={s.modalTitle}>Mikronährstoffe</Text>
          </View>
        </View>

        <ScrollView contentContainerStyle={s.modalContent}>
          {entries.length === 0 ? (
            <EmptyState
              title="Noch nichts eingetragen"
              description="Mikronährstoffe kommen aus Barcode-Produkten und KI-Analysen. Sobald Einträge vorliegen, siehst du hier die Abdeckung."
            />
          ) : (
            MICROS_TABLE.map(({ section, items }) => (
              <View key={section} style={{ marginBottom: space.xl }}>
                <Text style={s.caption}>{section}</Text>
                <Card padding="none" style={{ marginTop: space.sm }}>
                  {items.map((item, i, arr) => {
                    const val = (micros as any)[item.k] || 0;
                    const pct = Math.min(1, val / item.ref);
                    const col = pct >= 1 ? status.good : pct >= 0.5 ? status.mid : pct > 0 ? status.bad : theme.textTertiary;
                    return (
                      <View key={item.l} style={[s.microRow, i < arr.length - 1 && s.rowDivider]}>
                        <View style={s.microHead}>
                          <Text style={s.rowLabel}>{item.l}</Text>
                          <Text style={[s.rowValue, { color: col }]}>
                            {Math.round(val * 10) / 10}{item.u} <Text style={s.rowSub}>von {item.ref}{item.u}</Text>
                          </Text>
                        </View>
                        <View style={s.microTrack}>
                          <View style={[s.microFill, { width: `${pct * 100}%`, backgroundColor: col }]} />
                        </View>
                      </View>
                    );
                  })}
                </Card>
              </View>
            ))
          )}
          <View style={{ height: space.xxl * 2 }} />
        </ScrollView>
      </View>
    </Modal>
  );
}

// ─── Verlauf ──────────────────────────────────────────────────────────────────

type Range = '1W' | '2W' | '1M' | '2M' | '6M' | '1J' | '2J' | 'Alles';
const RANGES: Range[] = ['1W', '2W', '1M', '2M', '6M', '1J', '2J', 'Alles'];

function NutriHistoryScreen({ onClose, allLogs }: { onClose: () => void; allLogs: Record<string, DayLog> }) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);
  const [range, setRange] = useState<Range>('1W');

  function buildData() {
    const today = new Date();
    let days = 7;
    if (range === '2W') days = 14; else if (range === '1M') days = 30; else if (range === '2M') days = 60;
    else if (range === '6M') days = 180; else if (range === '1J') days = 365; else days = 730;
    const result = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today); d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const log = allLogs[key];
      const entries = log?.entries || [];
      const goal = log?.goal || DEFAULT_GOAL;
      const burned = log?.burned || 0;
      const dayNames = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
      const lbl = days <= 14 ? dayNames[d.getDay()] : days <= 60 ? `${d.getDate()}.${d.getMonth() + 1}` : `${d.getMonth() + 1}.${String(d.getFullYear()).slice(2)}`;
      result.push({
        label: lbl,
        score: calcNutritionScore(entries, goal, burned),
        kcal: calcKcalScore(entries, goal.kcal + burned),
        macro: calcMacroScore(entries, goal),
        micro: calcMicroScore(entries),
      });
    }
    return result;
  }

  const data = buildData();
  const scores = data.map(d => d.score);
  const avgScore = data.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
  const hasData = scores.some(v => v > 0);
  const chartW = W - 64, chartH = 120, padL = 28, padB = 18, padT = 16;
  const plotW = chartW - padL, plotH = chartH - padB - padT;
  const step = data.length > 30 ? Math.ceil(data.length / 8) : data.length > 14 ? 2 : 1;
  const points = data.map((d, i) => ({
    x: padL + (i / (data.length - 1 || 1)) * plotW,
    y: padT + plotH - ((d.score / 100) * plotH),
    ...d,
  }));
  const polyline = points.map(p => `${p.x},${p.y}`).join(' ');
  const col = scoreColor(avgScore, colors.isDark);
  let bestIdx = 0, worstIdx = 0;
  scores.forEach((sc, i) => { if (sc > scores[bestIdx]) bestIdx = i; if (sc < scores[worstIdx]) worstIdx = i; });
  const thisAvg = Math.round(data.slice(-7).reduce((a, d) => a + d.score, 0) / Math.min(7, data.length));
  const lastAvg = Math.round(data.slice(0, 7).reduce((a, d) => a + d.score, 0) / Math.min(7, data.length));
  const delta = thisAvg - lastAvg;

  const breakdown = [
    { label: 'Kalorien', value: Math.round(data.reduce((a, d) => a + d.kcal, 0) / (data.length || 1)) },
    { label: 'Makros', value: Math.round(data.reduce((a, d) => a + d.macro, 0) / (data.length || 1)) },
    { label: 'Mikronährstoffe', value: Math.round(data.reduce((a, d) => a + d.micro, 0) / (data.length || 1)) },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={s.modalHeader}>
        <TouchableOpacity style={s.navBtn} onPress={onClose} activeOpacity={0.7}>
          <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
            <Path d="M15 18l-6-6 6-6" stroke={theme.textPrimary} strokeWidth={2.2} strokeLinecap="round" />
          </Svg>
        </TouchableOpacity>
        <View>
          <Text style={s.caption}>Ernährung</Text>
          <Text style={s.modalTitle}>Verlauf</Text>
        </View>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.modalContent}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.rangeScroll}>
          {RANGES.map(r => (
            <TouchableOpacity
              key={r}
              onPress={() => setRange(r)}
              activeOpacity={0.7}
              style={[s.chip, range === r && s.chipActive]}
            >
              <Text style={[s.chipText, range === r && s.chipTextActive]}>{r}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {!hasData ? (
          <EmptyState
            title="Noch kein Verlauf"
            description="Sobald an mindestens einem Tag Mahlzeiten erfasst sind, entsteht hier die Kurve deines Nutrition Scores."
            style={{ marginTop: space.lg }}
          />
        ) : (
          <>
            <Card style={{ marginTop: space.lg, marginBottom: space.sm }}>
              <View style={s.scoreRow}>
                <Text style={[s.scoreBig, { color: col }]}>{avgScore || '–'}</Text>
                <Text style={s.scoreMax}>von 100</Text>
              </View>
              <Text style={s.caption}>Ø Nutrition Score · {range}</Text>
              {delta !== 0 && (
                <Text style={s.deltaText}>
                  {delta > 0 ? '+' : ''}{delta} gegenüber dem Zeitraum davor
                </Text>
              )}

              <View style={{ marginTop: space.lg }}>
                <Svg width={chartW} height={chartH}>
                  {[20, 40, 60, 80, 100].map(v => {
                    const y = padT + plotH - ((v / 100) * plotH);
                    return <Line key={v} x1={padL} y1={y} x2={chartW} y2={y} stroke={theme.borderLight} strokeWidth={0.5} />;
                  })}
                  {[20, 60, 100].map(v => {
                    const y = padT + plotH - ((v / 100) * plotH);
                    return <SvgText key={v} x={0} y={y + 3} fontSize={8} fill={theme.textTertiary}>{v}</SvgText>;
                  })}
                  {points.length > 1 && (
                    <Path
                      d={`M${points[0].x},${padT + plotH} L${points.map(p => `${p.x},${p.y}`).join(' L')} L${points[points.length - 1].x},${padT + plotH} Z`}
                      fill={`${col}15`}
                    />
                  )}
                  {points.length > 1 && (
                    <Polyline points={polyline} fill="none" stroke={col} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                  )}
                  {points.map((p, i) => {
                    const isLast = i === points.length - 1;
                    return (
                      <React.Fragment key={`pt${i}`}>
                        {isLast ? (
                          <>
                            <Circle cx={p.x} cy={p.y} r={5} fill={col} />
                            <Circle cx={p.x} cy={p.y} r={2.5} fill={colors.card} />
                          </>
                        ) : (
                          <Circle cx={p.x} cy={p.y} r={2.5} fill={col} />
                        )}
                        {(i % step === 0 || isLast) && (
                          <SvgText
                            x={p.x} y={chartH} fontSize={8}
                            fill={isLast ? theme.textPrimary : theme.textTertiary}
                            textAnchor="middle"
                          >
                            {p.label}
                          </SvgText>
                        )}
                      </React.Fragment>
                    );
                  })}
                </Svg>
              </View>
            </Card>

            <Card style={{ marginBottom: space.sm }}>
              <Text style={s.cardTitle}>Aufschlüsselung</Text>
              {breakdown.map(item => (
                <View key={item.label} style={{ marginBottom: space.md }}>
                  <View style={s.macroHead}>
                    <Text style={s.rowLabel}>{item.label}</Text>
                    <Text style={s.rowValue}>Ø {item.value} von 100</Text>
                  </View>
                  <GradientBar pct={item.value} color={theme.blue} trackColor={theme.cardSecondary} height={6} />
                </View>
              ))}
            </Card>

            <Card padding="none">
              <Text style={[s.cardTitle, { paddingHorizontal: space.lg, paddingTop: space.lg }]}>Auffälligkeiten</Text>
              <View style={[s.row, s.rowDivider]}>
                <Text style={s.rowLabel}>Bester Tag</Text>
                <Text style={s.rowValue}>{data[bestIdx]?.label ?? '–'} · {scores[bestIdx] || 0} Pkt</Text>
              </View>
              <View style={s.row}>
                <Text style={s.rowLabel}>Schwächster Tag</Text>
                <Text style={s.rowValue}>{data[worstIdx]?.label ?? '–'} · {scores[worstIdx] || 0} Pkt</Text>
              </View>
            </Card>
          </>
        )}

        <View style={{ height: space.xxl * 2 }} />
      </ScrollView>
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

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function NutritionScreen() {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);

  const [dayOffset, setDayOffset] = useState(0);
  const [dayLog, setDayLog] = useState<DayLog>({ date: getDateKey(0), entries: [], goal: DEFAULT_GOAL, burned: 0 });
  const [allLogs, setAllLogs] = useState<Record<string, DayLog>>({});
  const [showScanner, setShowScanner] = useState(false);
  const [showAddSheet, setShowAddSheet] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showGoals, setShowGoals] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showMacroDetail, setShowMacroDetail] = useState(false);
  const [showMicroDetail, setShowMicroDetail] = useState(false);
  const [activeMeal, setActiveMeal] = useState<MealSlot | null>(null);
  const [prefill, setPrefill] = useState<Partial<FoodEntry> | undefined>();
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [showAIContext, setShowAIContext] = useState(false);
  const [aiBase64, setAiBase64] = useState<string | null>(null);
  const [showReport, setShowReport] = useState(false);
  const [reportText, setReportText] = useState('');
  const [reportLoading, setReportLoading] = useState(false);
  const [strategy, setStrategy] = useState<CalorieStrategy>(DEFAULT_STRATEGY);
  const [burnedToday, setBurnedToday] = useState<number | null>(null);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  async function handleDayReport() {
    if (dayLog.entries.length === 0) {
      Alert.alert('Keine Einträge', 'Trag zuerst Mahlzeiten ein, dann lässt sich der Tag auswerten.');
      return;
    }
    setReportLoading(true);
    setShowReport(true);
    const report = await generateDayReport(dayLog.entries, dayLog.goal);
    setReportText(report || 'Der Report konnte nicht erstellt werden. Bitte später nochmal versuchen.');
    setReportLoading(false);
  }

  useFocusEffect(useCallback(() => {
    loadAll();
    fadeAnim.setValue(0);
    Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();
  }, []));

  async function loadAll() {
    const logs: Record<string, DayLog> = {};
    for (let i = 0; i < 730; i++) {
      const key = getDateKey(-i);
      const raw = await AsyncStorage.getItem(`nutrition_${key}`);
      if (raw) logs[key] = JSON.parse(raw);
    }
    setAllLogs(logs);
    await loadDay(dayOffset);
  }

  async function loadDay(offset: number) {
    const key = getDateKey(offset);
    const raw = await AsyncStorage.getItem(`nutrition_${key}`);
    const effective = await getEffectiveNutritionGoal(key);
    setStrategy(effective.strategy);
    setBurnedToday(effective.burned);
    const goal: Macros = { kcal: effective.kcal, protein: effective.protein, carbs: effective.carbs, fat: effective.fat };

    // Bei bulk/maintain/cut ist der Tagesverbrauch bereits über Apple Health (aktiv+passiv)
    // ins Ziel eingerechnet — zusätzliches Workout-"burned" oben drauf würde doppelt zählen.
    let burned = 0;
    if (effective.strategy.mode === 'manual') {
      const rawWorkouts = await AsyncStorage.getItem('workouts');
      if (rawWorkouts) {
        const ws = JSON.parse(rawWorkouts);
        const dayKey = getDateKey(offset);
        ws.forEach((w: any) => { if (w.date?.startsWith(dayKey) && w.calories) burned += w.calories; });
      }
    }
    if (raw) setDayLog({ ...JSON.parse(raw), goal, burned });
    else setDayLog({ date: key, entries: [], goal, burned });
  }

  async function changeDay(newOffset: number) {
    if (newOffset > 0) return;
    setDayOffset(newOffset);
    await loadDay(newOffset);
    fadeAnim.setValue(0);
    Animated.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
  }

  async function saveDay(entries: FoodEntry[]) {
    const updated = { ...dayLog, entries };
    setDayLog(updated);
    await AsyncStorage.setItem(`nutrition_${updated.date}`, JSON.stringify(updated));
    setAllLogs(prev => ({ ...prev, [updated.date]: updated }));
  }

  async function addEntry(entry: FoodEntry) {
    await saveDay([...dayLog.entries, entry]);
    setPrefill(undefined);
    setShowAddModal(false);
    setShowScanner(false);
    setShowAddSheet(false);
  }

  async function deleteEntry(id: string) {
    Alert.alert('Eintrag löschen?', 'Der Eintrag wird aus diesem Tag entfernt.', [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Löschen', style: 'destructive', onPress: async () => await saveDay(dayLog.entries.filter(e => e.id !== id)) },
    ]);
  }

  async function handlePhoto(fromCamera: boolean) {
    setShowAddSheet(false);
    await new Promise(resolve => setTimeout(resolve, 600));
    try {
      const permission = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          'Berechtigung nötig',
          fromCamera
            ? 'Bitte erlaube den Kamera-Zugriff in den iOS-Einstellungen.'
            : 'Bitte erlaube den Fotozugriff in den iOS-Einstellungen.',
        );
        return;
      }
      const result = fromCamera
        ? await ImagePicker.launchCameraAsync({ base64: true, quality: 0.4 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'] as any, base64: true, quality: 0.4 });
      if (result.canceled || !result.assets?.[0]?.base64) return;
      // Kontext-Dialog VOR der Analyse zeigen — die Analyse selbst startet erst danach (runAnalysis).
      setAiBase64(result.assets[0].base64);
      setShowAIContext(true);
    } catch (e: any) {
      Alert.alert('Fehler', e?.message || String(e) || 'Unbekannter Fehler');
    }
  }

  async function runAnalysis(context: string) {
    setShowAIContext(false);
    if (!aiBase64) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const food = await analyzeWithAI(aiBase64, context || undefined);
      if (!food) {
        const msg = 'Die KI-Analyse ist fehlgeschlagen.';
        setAiError(msg);
        Alert.alert('Fehler', msg);
        return;
      }
      setPrefill(food);
      setShowAddModal(true);
    } catch (e: any) {
      const msg = e?.message || String(e) || 'Unbekannter Fehler';
      setAiError(msg);
      Alert.alert('Fehler', msg);
    } finally {
      setAiLoading(false);
      setAiBase64(null);
    }
  }

  async function saveGoals(g: Macros) {
    await AsyncStorage.setItem('nutritionGoal', JSON.stringify(g));
    setDayLog(prev => ({ ...prev, goal: g }));
    setShowGoals(false);
  }

  async function saveStrategy(st: CalorieStrategy) {
    await saveCalorieStrategy(st);
    setStrategy(st);
  }

  const totals = sumMacros(dayLog.entries);
  const adjustedGoal = dayLog.goal.kcal + dayLog.burned;
  const kcalLeft = adjustedGoal - totals.kcal;
  const nutScore = calcNutritionScore(dayLog.entries, dayLog.goal, dayLog.burned);
  const macScore = calcMacroScore(dayLog.entries, dayLog.goal);
  const micScore = calcMicroScore(dayLog.entries);
  const nutCol = scoreColor(nutScore, colors.isDark);
  const hasEntries = dayLog.entries.length > 0;

  const mealGroups: Record<MealSlot, FoodEntry[]> = { Frühstück: [], Mittagessen: [], Abendessen: [], Snacks: [] };
  dayLog.entries.forEach(e => { const slot = getMealSlot(e.time); mealGroups[slot].push(e); });

  const micros = sumMicros(dayLog.entries);
  const microKeys = ['vitaminC', 'vitaminD', 'calcium', 'iron', 'magnesium', 'zinc'];
  const microOk = microKeys.filter(k => ((micros as any)[k] || 0) >= (MICRO_REFS[k] || 1)).length;

  const macroRows = [
    { label: 'Protein', value: Math.round(totals.protein), goal: dayLog.goal.protein },
    { label: 'Kohlenhydrate', value: Math.round(totals.carbs), goal: dayLog.goal.carbs },
    { label: 'Fett', value: Math.round(totals.fat), goal: dayLog.goal.fat },
  ];

  if (showScanner) {
    return (
      <BarcodeScanner
        onResult={food => { setPrefill(food); setShowScanner(false); setShowAddModal(true); }}
        onClose={() => setShowScanner(false)}
      />
    );
  }
  if (showHistory) {
    return <NutriHistoryScreen onClose={() => setShowHistory(false)} allLogs={allLogs} />;
  }

  const ringRadius = 88;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringPct = Math.min(0.98, adjustedGoal > 0 ? totals.kcal / adjustedGoal : 0);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        <Animated.View style={{ opacity: fadeAnim }}>

          {/* Kopf */}
          <View style={s.header}>
            <View style={{ flex: 1 }}>
              <Text style={s.caption}>Ernährung</Text>
              <View style={s.dayNav}>
                <TouchableOpacity style={s.navBtn} onPress={() => changeDay(dayOffset - 1)} activeOpacity={0.7}>
                  <Svg width={12} height={12} viewBox="0 0 24 24" fill="none">
                    <Path d="M15 18l-6-6 6-6" stroke={theme.textPrimary} strokeWidth={2.5} strokeLinecap="round" />
                  </Svg>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => changeDay(0)} activeOpacity={0.7}>
                  <Text style={s.title}>{formatDateLabel(dayOffset)}</Text>
                  <Text style={s.caption}>{formatDateSub(dayOffset)}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.navBtn, dayOffset === 0 && { opacity: 0.25 }]}
                  onPress={() => changeDay(dayOffset + 1)}
                  disabled={dayOffset === 0}
                  activeOpacity={0.7}
                >
                  <Svg width={12} height={12} viewBox="0 0 24 24" fill="none">
                    <Path d="M9 18l6-6-6-6" stroke={theme.textPrimary} strokeWidth={2.5} strokeLinecap="round" />
                  </Svg>
                </TouchableOpacity>
              </View>
            </View>
            <TouchableOpacity style={s.addBtn} onPress={() => setShowAddSheet(true)} activeOpacity={0.8}>
              <Text style={s.addBtnText}>Hinzufügen</Text>
            </TouchableOpacity>
          </View>

          {/* Kalorien */}
          <Card style={s.card}>
            <View style={s.ringWrap}>
              <Svg width={210} height={210} viewBox="0 0 210 210">
                <Circle cx={105} cy={105} r={ringRadius} fill="none" stroke={theme.cardSecondary} strokeWidth={14} />
                {totals.kcal > 0 && (
                  <Circle
                    cx={105} cy={105} r={ringRadius} fill="none"
                    stroke={theme.blue} strokeWidth={14}
                    strokeDasharray={`${ringPct * ringCirc} ${ringCirc}`}
                    strokeLinecap="round"
                    transform="rotate(-90 105 105)"
                  />
                )}
              </Svg>
              <View style={s.ringCenter}>
                <Text style={s.ringValue}>{Math.round(totals.kcal) || '–'}</Text>
                <Text style={s.ringLabel}>von {adjustedGoal} kcal</Text>
              </View>
            </View>

            <View style={s.statRow}>
              <View style={s.stat}>
                <Text style={s.statValue}>{Math.round(Math.max(0, kcalLeft))}</Text>
                <Text style={s.statLabel}>Übrig</Text>
              </View>
              <View style={s.statDivider} />
              <View style={s.stat}>
                <Text style={s.statValue}>{dayLog.goal.kcal}</Text>
                <Text style={s.statLabel}>Basis-Ziel</Text>
              </View>
              <View style={s.statDivider} />
              <View style={s.stat}>
                <Text style={s.statValue}>{dayLog.burned || '–'}</Text>
                <Text style={s.statLabel}>Verbrannt</Text>
              </View>
            </View>

            <TouchableOpacity onPress={() => setShowGoals(true)} activeOpacity={0.7}>
              <Text style={s.link}>Tagesziele ändern</Text>
            </TouchableOpacity>
          </Card>

          {!hasEntries ? (
            <EmptyState
              title="Heute noch nichts eingetragen"
              description="Scanne einen Barcode, fotografiere die Mahlzeit oder trag Kalorien und Makros von Hand ein."
              actionLabel="Eintrag hinzufügen"
              onAction={() => setShowAddSheet(true)}
              style={s.card}
            />
          ) : (
            <>
              {/* Nutrition Score */}
              <Card style={s.card}>
                <View style={s.scoreRow}>
                  <Text style={[s.scoreBig, { color: nutCol }]}>{nutScore || '–'}</Text>
                  <Text style={s.scoreMax}>von 100</Text>
                </View>
                <Text style={s.caption}>Nutrition Score</Text>
                <View style={{ marginTop: space.md }}>
                  <GradientBar pct={nutScore} color={nutCol} trackColor={theme.cardSecondary} height={4} />
                </View>
                <View style={s.linkRow}>
                  <TouchableOpacity onPress={() => setShowHistory(true)} activeOpacity={0.7}>
                    <Text style={s.link}>Verlauf</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={handleDayReport} activeOpacity={0.7}>
                    <Text style={s.link}>Tagesreport</Text>
                  </TouchableOpacity>
                </View>
              </Card>

              {/* Makros */}
              <Card onPress={() => setShowMacroDetail(true)} style={s.card}>
                <View style={s.cardHead}>
                  <Text style={s.cardTitle}>Makros</Text>
                  <Text style={s.cardScore}>{macScore || '–'} von 100</Text>
                </View>
                {macroRows.map(m => (
                  <View key={m.label} style={{ marginBottom: space.sm }}>
                    <View style={s.macroHead}>
                      <Text style={s.rowLabel}>{m.label}</Text>
                      <Text style={s.rowValue}>{m.value} g <Text style={s.rowSub}>von {m.goal} g</Text></Text>
                    </View>
                    <GradientBar
                      pct={Math.min(100, m.goal > 0 ? (m.value / m.goal) * 100 : 0)}
                      color={theme.blue}
                      trackColor={theme.cardSecondary}
                      height={4}
                    />
                  </View>
                ))}
                <Text style={s.link}>Details</Text>
              </Card>

              {/* Mikronährstoffe */}
              <Card onPress={() => setShowMicroDetail(true)} style={s.card}>
                <View style={s.cardHead}>
                  <Text style={s.cardTitle}>Mikronährstoffe</Text>
                  <Text style={s.cardScore}>{micScore || '–'} von 100</Text>
                </View>
                <Text style={s.rowSub}>
                  {microOk} von {microKeys.length} wichtigen Werten im Zielbereich
                </Text>
                <Text style={s.link}>Details</Text>
              </Card>

              {/* Mahlzeiten */}
              <Text style={s.sectionLabel}>Mahlzeiten</Text>
              <Card padding="none" style={s.card}>
                {MEAL_SLOTS.map((meal, i) => {
                  const entries = mealGroups[meal];
                  const tot = sumMacros(entries);
                  const has = entries.length > 0;
                  return (
                    <TouchableOpacity
                      key={meal}
                      style={[s.row, i < MEAL_SLOTS.length - 1 && s.rowDivider]}
                      onPress={() => setActiveMeal(meal)}
                      activeOpacity={0.7}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={s.rowLabel}>{meal}</Text>
                        <Text style={s.rowSub}>
                          {has ? `${entries.length} ${entries.length === 1 ? 'Eintrag' : 'Einträge'}` : 'Noch nichts'}
                        </Text>
                      </View>
                      <Text style={s.rowValue}>{has ? `${Math.round(tot.kcal)} kcal` : '–'}</Text>
                      <Chevron color={theme.textTertiary} />
                    </TouchableOpacity>
                  );
                })}
              </Card>
            </>
          )}

          {aiError && (
            <Card tone="flat" style={[s.card, { borderColor: theme.red }]}>
              <View style={s.errorRow}>
                <Text style={s.errorText}>KI-Analyse fehlgeschlagen: {aiError}</Text>
                <TouchableOpacity onPress={() => setAiError(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={s.errorText}>×</Text>
                </TouchableOpacity>
              </View>
            </Card>
          )}

          <View style={{ height: space.xxl * 3 }} />
        </Animated.View>
      </ScrollView>

      {aiLoading && (
        <View style={[StyleSheet.absoluteFill, s.loadingOverlay]}>
          <Card>
            <ActivityIndicator size="large" color={theme.blue} />
            <Text style={s.loadingTitle}>Die KI analysiert die Mahlzeit</Text>
            <Text style={s.loadingSub}>Das dauert ein paar Sekunden.</Text>
          </Card>
        </View>
      )}

      <Modal visible={showAddSheet} transparent animationType="slide">
        <AddOptionsSheet
          loading={aiLoading}
          onBarcode={() => { setShowAddSheet(false); setShowScanner(true); }}
          onCamera={() => handlePhoto(true)}
          onGallery={() => handlePhoto(false)}
          onManual={() => { setShowAddSheet(false); setPrefill(undefined); setShowAddModal(true); }}
          onClose={() => setShowAddSheet(false)}
        />
      </Modal>

      <Modal visible={showAddModal} transparent animationType="slide">
        <View style={s.modalBackdrop}>
          <AddEntryModal prefill={prefill} onSave={addEntry} onClose={() => { setShowAddModal(false); setPrefill(undefined); }} />
        </View>
      </Modal>

      {showAIContext && (
        <AIContextModal onSubmit={runAnalysis} onClose={() => { setShowAIContext(false); setAiBase64(null); }} />
      )}

      <Modal visible={showGoals} transparent animationType="slide">
        <View style={s.modalBackdrop}>
          <GoalsModal
            goals={dayLog.goal} strategy={strategy} burned={burnedToday}
            onSave={saveGoals} onSaveStrategy={saveStrategy} onClose={() => setShowGoals(false)}
          />
        </View>
      </Modal>

      {activeMeal && (
        <MealDetailModal
          meal={activeMeal} entries={mealGroups[activeMeal]}
          onDelete={deleteEntry}
          onAdd={() => { setActiveMeal(null); setShowAddSheet(true); }}
          onClose={() => setActiveMeal(null)}
        />
      )}

      {showMacroDetail && <MacroDetailModal entries={dayLog.entries} goal={dayLog.goal} onClose={() => setShowMacroDetail(false)} />}
      {showMicroDetail && <MicroDetailModal entries={dayLog.entries} onClose={() => setShowMicroDetail(false)} />}

      <Modal visible={showReport} transparent animationType="slide">
        <View style={s.sheetOverlay}>
          <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={() => setShowReport(false)} />
          <View style={[s.sheet, { maxHeight: '80%' }]}>
            <View style={s.grabber} />
            <View style={s.sheetHead}>
              <Text style={s.sheetTitle}>Tagesreport</Text>
              <TouchableOpacity onPress={() => setShowReport(false)} style={s.closeBtn} activeOpacity={0.7}>
                <Text style={s.closeBtnText}>Schliessen</Text>
              </TouchableOpacity>
            </View>
            {reportLoading ? (
              <View style={s.reportLoading}>
                <ActivityIndicator size="large" color={theme.blue} />
                <Text style={s.loadingSub}>Die KI wertet deinen Tag aus.</Text>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false}>
                <Text style={s.reportText}>{reportText}</Text>
                <View style={{ height: space.xxl }} />
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = (theme: Palette) => StyleSheet.create({
  scroll: { paddingHorizontal: space.lg, paddingBottom: space.xxl * 2 },
  center: { flex: 1, backgroundColor: theme.bg, justifyContent: 'center', padding: space.lg },

  header: { flexDirection: 'row', alignItems: 'flex-start', paddingTop: space.xxl * 2, marginBottom: space.xl },
  caption: { ...type.caption, color: theme.textSecondary },
  title: { ...type.title, color: theme.textPrimary },
  dayNav: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.xs },
  navBtn: {
    width: 34, height: 34, borderRadius: radius.pill,
    backgroundColor: theme.cardSecondary, alignItems: 'center', justifyContent: 'center',
  },
  addBtn: {
    backgroundColor: theme.blue, borderRadius: radius.pill,
    paddingHorizontal: space.lg, paddingVertical: space.sm,
  },
  addBtnText: { ...type.label, fontWeight: '600', color: '#fff' },

  sectionLabel: { ...type.caption, color: theme.textSecondary, marginTop: space.lg, marginBottom: space.sm },
  card: { marginBottom: space.sm },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: space.md },
  cardTitle: { ...type.heading, color: theme.textPrimary },
  cardScore: { ...type.label, fontWeight: '600', color: theme.textSecondary },

  ringWrap: { alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  ringCenter: { position: 'absolute', alignItems: 'center' },
  ringValue: { ...type.display, color: theme.textPrimary },
  ringLabel: { ...type.caption, color: theme.textSecondary },

  statRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: space.lg },
  stat: { flex: 1, alignItems: 'center' },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: theme.borderLight },
  statValue: { ...type.heading, color: theme.textPrimary },
  statLabel: { ...type.caption, color: theme.textSecondary, marginTop: space.xs },

  scoreRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
  scoreBig: { ...type.display, letterSpacing: -1.5 },
  scoreMax: { ...type.label, color: theme.textSecondary },
  deltaText: { ...type.caption, color: theme.textSecondary, marginTop: space.xs },

  linkRow: { flexDirection: 'row', gap: space.xl, marginTop: space.md },
  link: { ...type.label, fontWeight: '600', color: theme.blue, marginTop: space.md },

  macroHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: space.xs },
  macroTitle: { ...type.heading, color: theme.textPrimary },
  macroAmount: { ...type.label, fontWeight: '600', color: theme.textPrimary },
  macroRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: space.sm },
  macroLabel: { ...type.label, color: theme.textSecondary },
  macroValue: { ...type.label, fontWeight: '600', color: theme.textPrimary },

  row: {
    flexDirection: 'row', alignItems: 'center', gap: space.md,
    paddingHorizontal: space.lg, paddingVertical: space.md,
  },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.borderLight },
  rowLabel: { ...type.body, color: theme.textPrimary },
  rowValue: { ...type.label, fontWeight: '600', color: theme.textPrimary },
  rowSub: { ...type.caption, color: theme.textSecondary },

  microRow: { paddingHorizontal: space.lg, paddingVertical: space.md },
  microHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: space.xs },
  microTrack: { height: 4, backgroundColor: theme.cardSecondary, borderRadius: radius.pill, overflow: 'hidden' },
  microFill: { height: '100%', borderRadius: radius.pill },

  modalHeader: {
    flexDirection: 'row', alignItems: 'center', gap: space.md,
    paddingHorizontal: space.lg, paddingTop: space.xxl * 2, paddingBottom: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.borderLight,
  },
  modalTitle: { ...type.title, color: theme.textPrimary },
  modalContent: { paddingHorizontal: space.lg, paddingTop: space.lg },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },

  sheetOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: {
    backgroundColor: theme.card,
    borderTopLeftRadius: space.xl, borderTopRightRadius: space.xl,
    paddingHorizontal: space.xl, paddingTop: space.md, paddingBottom: space.xl,
  },
  sheetScroll: {
    backgroundColor: theme.card,
    borderTopLeftRadius: space.xl, borderTopRightRadius: space.xl,
    maxHeight: '92%',
  },
  sheetScrollContent: { paddingHorizontal: space.xl, paddingTop: space.md, paddingBottom: space.xl },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.lg },
  sheetTitle: { ...type.title, color: theme.textPrimary },
  sheetBody: { ...type.body, color: theme.textSecondary },
  grabber: {
    width: 36, height: 4, borderRadius: radius.pill, alignSelf: 'center',
    backgroundColor: theme.border, marginBottom: space.lg,
  },
  closeBtn: {
    paddingHorizontal: space.md, paddingVertical: space.sm,
    borderRadius: radius.pill, backgroundColor: theme.cardSecondary,
  },
  closeBtnText: { ...type.label, color: theme.textSecondary },

  optionRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  optionLabel: { ...type.body, fontWeight: '600', color: theme.textPrimary },
  optionSub: { ...type.caption, color: theme.textSecondary, marginTop: 2 },

  fieldLabel: { ...type.caption, color: theme.textSecondary, marginBottom: space.sm },
  fieldRow: { flexDirection: 'row', gap: space.md },
  input: {
    backgroundColor: theme.cardSecondary, borderRadius: radius.card,
    paddingHorizontal: space.lg, paddingVertical: space.md,
    ...type.body, color: theme.textPrimary,
  },
  goalPreview: { ...type.title, color: theme.blue, marginTop: space.xs },

  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: {
    paddingHorizontal: space.md, paddingVertical: space.sm,
    borderRadius: radius.pill, backgroundColor: theme.cardSecondary,
  },
  chipActive: { backgroundColor: theme.blue },
  chipText: { ...type.label, color: theme.textSecondary },
  chipTextActive: { color: '#fff', fontWeight: '600' },
  rangeScroll: { gap: space.sm, flexDirection: 'row', paddingVertical: space.sm },

  offsetBtn: {
    flex: 1, paddingVertical: space.md, borderRadius: radius.card, alignItems: 'center',
    backgroundColor: theme.cardSecondary, borderWidth: 1, borderColor: 'transparent',
  },
  offsetBtnActive: { borderColor: theme.blue, backgroundColor: theme.blueLight },
  offsetText: { ...type.label, fontWeight: '600', color: theme.textSecondary },
  offsetTextActive: { color: theme.blue },

  primaryBtn: {
    backgroundColor: theme.blue, borderRadius: radius.card,
    padding: space.lg, alignItems: 'center', marginTop: space.xl,
  },
  primaryBtnText: { ...type.body, fontWeight: '600', color: '#fff' },
  textBtn: { paddingVertical: space.md, alignItems: 'center' },
  textBtnLabel: { ...type.label, color: theme.textSecondary },

  errorRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  errorText: { ...type.label, color: theme.red, flex: 1 },

  loadingOverlay: { backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: space.xl },
  loadingTitle: { ...type.body, fontWeight: '600', color: theme.textPrimary, marginTop: space.md, textAlign: 'center' },
  loadingSub: { ...type.label, color: theme.textSecondary, marginTop: space.xs, textAlign: 'center' },
  reportLoading: { alignItems: 'center', paddingVertical: space.xxl, gap: space.md },
  reportText: { ...type.body, color: theme.textPrimary, lineHeight: 24 },

  scanOverlay: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scanFrame: { width: 250, height: 150, borderWidth: 2, borderColor: '#fff', borderRadius: radius.card },
  scanHint: { ...type.label, color: '#fff', marginTop: space.lg },
  scanLoading: { backgroundColor: 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center' },
  scanLoadingText: { ...type.label, color: '#fff', marginTop: space.sm },
  scanClose: {
    position: 'absolute', top: space.xxl * 2, right: space.lg,
    backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: radius.pill,
    paddingHorizontal: space.lg, paddingVertical: space.sm,
  },
  scanCloseText: { ...type.label, fontWeight: '600', color: '#fff' },
});
