// components/Card.tsx
// Die eine Kartendefinition der App. Vorher gab es rund vierzig inline definierte
// `cardStyle`-Objekte mit unterschiedlichen Radien, Paddings und Schatten.
//
//   <Card>…</Card>                      normale Karte
//   <Card onPress={…}>…</Card>          antippbare Karte
//   <Card padding="sm">…</Card>         engere Karte (Listenkacheln)
//   <Card tone="flat">…</Card>          ohne Schatten, mit feiner Linie

import React from 'react';
import { StyleProp, TouchableOpacity, View, ViewStyle } from 'react-native';
import { radius, space } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';

export interface CardProps {
  children: React.ReactNode;
  /** Macht die Karte antippbar. */
  onPress?: () => void;
  /** `lg` (Standard) für Inhaltskarten, `sm` für kompakte Kacheln, `none` wenn der Inhalt selbst paddet. */
  padding?: 'lg' | 'sm' | 'none';
  /** `raised` (Standard) mit Schatten, `flat` mit Umrandung statt Schatten. */
  tone?: 'raised' | 'flat';
  style?: StyleProp<ViewStyle>;
}

export function Card({ children, onPress, padding = 'lg', tone = 'raised', style }: CardProps) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);

  const paddingValue = padding === 'none' ? 0 : padding === 'sm' ? space.md : space.lg;

  const base: ViewStyle = {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    padding: paddingValue,
    ...(tone === 'raised'
      ? theme.shadow
      : { borderWidth: 1, borderColor: theme.borderLight }),
  };

  if (onPress) {
    return (
      <TouchableOpacity style={[base, style]} onPress={onPress} activeOpacity={0.7}>
        {children}
      </TouchableOpacity>
    );
  }

  return <View style={[base, style]}>{children}</View>;
}

export default Card;
