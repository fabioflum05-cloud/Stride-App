// components/EmptyState.tsx
// Der eine Leerzustand der App. Statt einer 0, eines leeren Diagramms oder einer
// verschwundenen Karte steht hier: was fehlt, warum es fehlt, und was der nächste
// Schritt ist. Ruhig formuliert, ohne Emoji, im Card-Stil.
//
//   <EmptyState
//     title="Noch keine Schlafdaten"
//     description="Trage deine Uhr in Apple Health ein oder erfasse den Schlaf manuell."
//     actionLabel="Schlaf eintragen"
//     onAction={() => router.push('/sleep')}
//   />

import React from 'react';
import { StyleProp, StyleSheet, Text, TouchableOpacity, ViewStyle } from 'react-native';
import { Card } from './Card';
import { radius, space, type } from '../constants/design';
import { getFullPalette, useAppTheme } from '../constants/ThemeContext';

export function EmptyState({ title, description, actionLabel, onAction, hint, style }: {
  /** Was fehlt — als Feststellung, nicht als Fehler. */
  title: string;
  /** Warum es fehlt und was der nächste Schritt ist. */
  description: string;
  /** Beschriftung des Hauptwegs nach vorn. Ohne onAction wird nichts angezeigt. */
  actionLabel?: string;
  onAction?: () => void;
  /** Optionaler Zusatz, z.B. ein Hinweis auf die Wartezeit bis zur Baseline. */
  hint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const theme = getFullPalette(colors);
  const s = styles(theme);

  return (
    <Card style={style}>
      <Text style={s.title}>{title}</Text>
      <Text style={s.description}>{description}</Text>
      {hint ? <Text style={s.hint}>{hint}</Text> : null}
      {actionLabel && onAction ? (
        <TouchableOpacity style={s.action} onPress={onAction} activeOpacity={0.85}>
          <Text style={s.actionText}>{actionLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </Card>
  );
}

const styles = (theme: ReturnType<typeof getFullPalette>) => StyleSheet.create({
  title: { ...type.heading, color: theme.textPrimary, marginBottom: space.xs },
  description: { ...type.body, color: theme.textSecondary },
  hint: { ...type.caption, color: theme.textTertiary, marginTop: space.sm },
  action: {
    marginTop: space.lg, alignSelf: 'flex-start',
    backgroundColor: theme.cardSecondary, borderRadius: radius.pill,
    paddingHorizontal: space.lg, paddingVertical: space.md,
  },
  actionText: { ...type.label, fontWeight: '600', color: theme.textPrimary },
});

export default EmptyState;
