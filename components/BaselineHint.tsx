// components/BaselineHint.tsx
// Zeigt den Aufbaufortschritt, solange eine Baseline noch nicht belastbar ist.
// Statt einen Wert wegzulassen (und wie ein Fehler aussehen zu lassen) sagt die App,
// wie weit sie ist: "Baseline wird aufgebaut (3 von 5 Tagen)".

import React from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { radius, space, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';
import { type BaselineResult, describeBaselineProgress } from '../utils/baseline';

export function BaselineHint({ baseline, label, style }: {
  baseline: BaselineResult;
  /** Worum es geht, z.B. "HRV-Vergleich". Optional. */
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);

  if (baseline.ready) return null;

  const progress = baseline.required > 0
    ? Math.min(1, baseline.count / baseline.required)
    : 0;

  return (
    <View style={[styles(theme).wrap, style]}>
      <View style={styles(theme).track}>
        <View style={[styles(theme).fill, { width: `${Math.round(progress * 100)}%` }]} />
      </View>
      <Text style={styles(theme).text}>
        {label ? `${label}: ` : ''}{describeBaselineProgress(baseline)}
      </Text>
    </View>
  );
}

const styles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  wrap: { gap: space.sm },
  track: {
    height: 4, borderRadius: radius.pill, overflow: 'hidden',
    backgroundColor: theme.cardSecondary,
  },
  fill: { height: '100%', borderRadius: radius.pill, backgroundColor: theme.textTertiary },
  text: { ...type.caption, color: theme.textSecondary },
});

export default BaselineHint;
