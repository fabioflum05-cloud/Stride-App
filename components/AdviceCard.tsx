// components/AdviceCard.tsx
// Die Tagesempfehlung als Karte. Farbe nur über die drei Statusfarben aus design.ts,
// und immer mit den Gründen darunter — eine Empfehlung ohne Begründung ist eine Ansage.

import React from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { Card } from './Card';
import { radius, space, statusColors, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';
import { type AdviceLevel, type DailyAdvice } from '../utils/dailyAdvice';

const LEVEL_LABEL: Record<AdviceLevel, string> = {
  push: 'Volle Einheit',
  normal: 'Normal',
  locker: 'Locker',
  ruhe: 'Ruhe',
};

export function AdviceCard({ advice, style }: {
  advice: DailyAdvice;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const status = statusColors(colors.isDark);
  const s = styles(theme);

  const accent =
    advice.level === 'push' ? status.good :
    advice.level === 'normal' ? status.good :
    advice.level === 'locker' ? status.mid :
    status.bad;

  const accentSoft =
    advice.level === 'push' ? status.goodSoft :
    advice.level === 'normal' ? status.goodSoft :
    advice.level === 'locker' ? status.midSoft :
    status.badSoft;

  return (
    <Card style={style}>
      <View style={s.head}>
        <Text style={s.headline}>{advice.headline}</Text>
        <View style={[s.badge, { backgroundColor: accentSoft }]}>
          <Text style={[s.badgeText, { color: accent }]}>{LEVEL_LABEL[advice.level]}</Text>
        </View>
      </View>

      <View style={s.reasons}>
        {advice.reasons.map(reason => (
          <View key={reason.key} style={s.reasonRow}>
            <View style={[s.dot, { backgroundColor: accent }]} />
            <Text style={s.reasonText}>{reason.text}</Text>
          </View>
        ))}
      </View>

      {advice.limitedDataNote && (
        <Text style={s.limited}>{advice.limitedDataNote}</Text>
      )}

      <Text style={s.disclaimer}>Eine Empfehlung aus deinen eigenen Werten, keine Diagnose.</Text>
    </Card>
  );
}

const styles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.md },
  headline: { ...type.heading, color: theme.textPrimary, flex: 1 },
  badge: { paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: radius.pill },
  badgeText: { ...type.caption, fontWeight: '600' },

  reasons: { gap: space.sm },
  reasonRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  dot: { width: 5, height: 5, borderRadius: radius.pill, marginTop: 7 },
  reasonText: { ...type.label, color: theme.textSecondary, flex: 1 },

  limited: { ...type.caption, color: theme.textSecondary, marginTop: space.md },
  disclaimer: { ...type.caption, color: theme.textTertiary, marginTop: space.md },
});

export default AdviceCard;
