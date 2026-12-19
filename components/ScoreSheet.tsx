// components/ScoreSheet.tsx
// "Warum dieser Wert?" — zeigt die Einzelkomponenten hinter einem Score.
// Die Beiträge kommen aus utils/scoreBreakdown.ts und summieren sich exakt zum Score;
// das ist der Punkt der ganzen Ansicht, deshalb steht die Summe auch sichtbar darunter.

import React from 'react';
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { radius, space, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';
import { type ScoreBreakdown } from '../utils/scoreBreakdown';

export function ScoreSheet({ visible, onClose, title, breakdown, note }: {
  visible: boolean;
  onClose: () => void;
  title: string;
  breakdown: ScoreBreakdown | null;
  /** Zusätzliche Einordnung, z.B. "HRV 12 % unter deinem Schnitt". */
  note?: string | null;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);

  const maxContribution = breakdown
    ? Math.max(1, ...breakdown.components.map(c => c.contribution))
    : 1;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.overlay}>
        <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
        <View style={s.sheet}>
          <View style={s.grabber} />

          <View style={s.head}>
            <View style={{ flex: 1 }}>
              <Text style={s.caption}>Warum dieser Wert?</Text>
              <Text style={s.title}>{title}</Text>
            </View>
            {breakdown && <Text style={s.score}>{breakdown.score}</Text>}
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            {!breakdown || breakdown.components.length === 0 ? (
              <Text style={s.body}>
                Für heute liegen noch keine Werte vor, aus denen sich dieser Score berechnen lässt.
              </Text>
            ) : (
              <>
                {breakdown.components.map(c => (
                  <View key={c.key} style={s.row}>
                    <View style={s.rowHead}>
                      <Text style={s.rowLabel}>{c.label}</Text>
                      <Text style={s.rowDisplay}>{c.display}</Text>
                      <Text style={s.rowWeight}>{Math.round(c.weight * 100)} %</Text>
                      <Text style={s.rowContribution}>{c.contribution}</Text>
                    </View>
                    <View style={s.track}>
                      <View style={[s.fill, { width: `${(c.contribution / maxContribution) * 100}%` }]} />
                    </View>
                  </View>
                ))}

                <View style={s.sumRow}>
                  <Text style={s.sumLabel}>Summe</Text>
                  <Text style={s.sumValue}>{breakdown.score}</Text>
                </View>

                {breakdown.coverage < 0.999 && (
                  <Text style={s.hint}>
                    Der Score beruht auf {Math.round(breakdown.coverage * 100)} % der Komponenten.
                    Die Gewichtung der fehlenden Werte wird auf die vorhandenen umgelegt, statt
                    einen Platzhalter einzusetzen.
                  </Text>
                )}

                {breakdown.missing.length > 0 && (
                  <View style={s.missingBlock}>
                    {breakdown.missing.map(m => (
                      <Text key={m.key} style={s.missingText}>
                        {m.label}: {m.reason}
                      </Text>
                    ))}
                  </View>
                )}

                {note && <Text style={s.note}>{note}</Text>}
              </>
            )}

            <TouchableOpacity style={s.closeBtn} onPress={onClose} activeOpacity={0.85}>
              <Text style={s.closeBtnText}>Schliessen</Text>
            </TouchableOpacity>
            <View style={{ height: space.lg }} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: theme.card,
    borderTopLeftRadius: space.xl, borderTopRightRadius: space.xl,
    paddingHorizontal: space.xl, paddingTop: space.md, paddingBottom: space.xl,
    maxHeight: '80%',
  },
  grabber: {
    width: 36, height: 4, borderRadius: radius.pill, alignSelf: 'center',
    backgroundColor: theme.border, marginBottom: space.lg,
  },

  head: { flexDirection: 'row', alignItems: 'center', marginBottom: space.xl },
  caption: { ...type.caption, color: theme.textSecondary, marginBottom: space.xs },
  title: { ...type.title, color: theme.textPrimary },
  score: { ...type.display, color: theme.textPrimary },

  body: { ...type.body, color: theme.textSecondary },

  row: { marginBottom: space.lg },
  rowHead: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm, marginBottom: space.sm },
  rowLabel: { ...type.label, fontWeight: '600', color: theme.textPrimary, flex: 1 },
  rowDisplay: { ...type.label, color: theme.textSecondary },
  rowWeight: { ...type.caption, color: theme.textTertiary, width: 40, textAlign: 'right' },
  rowContribution: { ...type.label, fontWeight: '600', color: theme.textPrimary, width: 28, textAlign: 'right' },
  track: { height: 4, borderRadius: radius.pill, backgroundColor: theme.cardSecondary, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill, backgroundColor: theme.blue },

  sumRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline',
    paddingTop: space.md, marginBottom: space.md,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.borderLight,
  },
  sumLabel: { ...type.label, color: theme.textSecondary },
  sumValue: { ...type.heading, color: theme.textPrimary },

  hint: { ...type.caption, color: theme.textSecondary, marginBottom: space.md },
  missingBlock: { gap: space.xs, marginBottom: space.md },
  missingText: { ...type.caption, color: theme.textSecondary },
  note: { ...type.label, color: theme.textPrimary, marginBottom: space.md },

  closeBtn: {
    backgroundColor: theme.cardSecondary, borderRadius: radius.card,
    padding: space.lg, alignItems: 'center', marginTop: space.sm,
  },
  closeBtnText: { ...type.body, fontWeight: '600', color: theme.textPrimary },
});

export default ScoreSheet;
