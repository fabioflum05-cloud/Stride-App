// components/ScoreRing.tsx
// Ein Ring der Startseite. Ohne Daten bleibt er grau und zeigt "–" plus den Grund —
// nie eine erfundene Zahl und nie ein stillschweigend weggelassener Wert.

import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { space, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export function ScoreRing({ value, label, unit, reason, color, onPress, size = 86, stroke = 6 }: {
  /** 0-100, oder null wenn keine Daten vorliegen. */
  value: number | null;
  label: string;
  /** Einheit hinter der Zahl, z.B. "%". Leer lassen für Punkte-Scores. */
  unit?: string;
  /** Kurzer Grund, warum kein Wert da ist — nur sichtbar wenn value null ist. */
  reason?: string | null;
  color: string;
  onPress?: () => void;
  size?: number;
  stroke?: number;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);

  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const anim = useRef(new Animated.Value(0)).current;

  // Der Ring soll die Skala 0–100 abbilden; Belastungswerte über 100 % werden für die
  // Darstellung gedeckelt, die Zahl in der Mitte zeigt weiterhin den echten Wert.
  const filled = value === null ? 0 : Math.max(0, Math.min(value, 100)) / 100;

  useEffect(() => {
    Animated.timing(anim, { toValue: filled, duration: 900, useNativeDriver: false }).start();
  }, [filled, anim]);

  const dashOffset = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [circumference, 0],
  });

  const trackColor = theme.cardSecondary;
  const strokeColor = value === null ? trackColor : color;

  const body = (
    <View style={s.wrap}>
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={size} height={size} style={[StyleSheet.absoluteFill, { transform: [{ rotate: '-90deg' }] }]}>
          <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={trackColor} strokeWidth={stroke} />
          {value !== null && (
            <AnimatedCircle
              cx={size / 2} cy={size / 2} r={r} fill="none"
              stroke={strokeColor} strokeWidth={stroke} strokeLinecap="round"
              strokeDasharray={circumference} strokeDashoffset={dashOffset}
            />
          )}
        </Svg>
        <View style={s.center}>
          <Text style={[s.value, value === null && s.valueEmpty]}>
            {value === null ? '–' : value}
          </Text>
          {value !== null && unit ? <Text style={s.unit}>{unit}</Text> : null}
        </View>
      </View>

      <Text style={s.label}>{label}</Text>
      {value === null && reason ? <Text style={s.reason}>{reason}</Text> : null}
    </View>
  );

  if (!onPress) return body;

  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.7} style={{ flex: 1 }}>
      {body}
    </TouchableOpacity>
  );
}

const styles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  wrap: { alignItems: 'center', flex: 1, gap: space.sm },
  center: { alignItems: 'center', flexDirection: 'row', gap: 1 },
  value: { ...type.title, color: theme.textPrimary },
  valueEmpty: { color: theme.textTertiary },
  unit: { ...type.caption, color: theme.textSecondary },
  label: { ...type.label, color: theme.textPrimary },
  reason: { ...type.caption, color: theme.textSecondary, textAlign: 'center' },
});

export default ScoreRing;
