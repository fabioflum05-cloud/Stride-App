// utils/baseline.test.ts

import {
  BASELINE_MAX_DAYS,
  BASELINE_MIN_DAYS,
  BASELINE_PREFERRED_DAYS,
  compareToBaseline,
  type DatedValue,
  describeBaselineProgress,
  describeComparison,
  rollingBaseline,
} from './baseline';

const NOW = new Date('2026-12-19T08:00:00');

/** Hilfsfunktion: Wert vor `daysAgo` Tagen. */
function ago(daysAgo: number, value: number | null): DatedValue {
  const d = new Date(NOW);
  d.setDate(d.getDate() - daysAgo);
  return { date: d.toISOString(), value };
}

describe('rollingBaseline', () => {
  it('ist nicht bereit unter 5 Messwerten', () => {
    const r = rollingBaseline([ago(1, 50), ago(2, 52), ago(3, 48)], NOW);
    expect(r.ready).toBe(false);
    expect(r.median).toBeNull();
    expect(r.count).toBe(3);
    expect(r.required).toBe(BASELINE_MIN_DAYS);
  });

  it('ist ab genau 5 Messwerten bereit', () => {
    const r = rollingBaseline([ago(1, 50), ago(2, 52), ago(3, 48), ago(4, 54), ago(5, 51)], NOW);
    expect(r.ready).toBe(true);
    expect(r.median).toBe(51);
    expect(r.windowDays).toBe(BASELINE_PREFERRED_DAYS);
  });

  it('nimmt bei ungerader Anzahl den mittleren Wert', () => {
    const r = rollingBaseline([ago(1, 10), ago(2, 20), ago(3, 30), ago(4, 40), ago(5, 100)], NOW);
    expect(r.median).toBe(30);
  });

  it('mittelt bei gerader Anzahl die beiden mittleren Werte', () => {
    const r = rollingBaseline(
      [ago(1, 10), ago(2, 20), ago(3, 30), ago(4, 40), ago(5, 50), ago(6, 60)],
      NOW,
    );
    expect(r.median).toBe(35);
  });

  it('weitet das Fenster auf 28 Tage, wenn 14 Tage zu wenig hergeben', () => {
    const points = [ago(1, 50), ago(2, 52), ago(20, 60), ago(22, 62), ago(25, 58)];
    const r = rollingBaseline(points, NOW);
    expect(r.ready).toBe(true);
    expect(r.windowDays).toBe(BASELINE_MAX_DAYS);
    expect(r.count).toBe(5);
  });

  it('ignoriert Werte ausserhalb von 28 Tagen', () => {
    const points = [ago(1, 50), ago(2, 52), ago(3, 48), ago(4, 54), ago(40, 999)];
    const r = rollingBaseline(points, NOW);
    expect(r.ready).toBe(false);
    expect(r.count).toBe(4);
  });

  it('ignoriert null, undefined und unlesbare Daten', () => {
    const points: DatedValue[] = [
      ago(1, 50), ago(2, null), { date: 'kaputt', value: 70 },
      ago(3, 52), ago(4, undefined as unknown as null), ago(5, 48), ago(6, 54), ago(7, 51),
    ];
    const r = rollingBaseline(points, NOW);
    expect(r.count).toBe(5);
    expect(r.median).toBe(51);
  });

  it('ignoriert Werte aus der Zukunft', () => {
    const r = rollingBaseline([ago(-3, 999), ago(1, 50), ago(2, 52), ago(3, 48), ago(4, 54)], NOW);
    expect(r.count).toBe(4);
    expect(r.ready).toBe(false);
  });
});

describe('compareToBaseline', () => {
  const ready = rollingBaseline(
    [ago(1, 50), ago(2, 50), ago(3, 50), ago(4, 50), ago(5, 50)],
    NOW,
  );

  it('rechnet die relative und absolute Abweichung aus', () => {
    const c = compareToBaseline(44, ready);
    expect(c.deltaPct).toBe(-12);
    expect(c.deltaAbs).toBe(-6);
  });

  it('ist null ohne aktuellen Wert', () => {
    expect(compareToBaseline(null, ready).deltaPct).toBeNull();
    expect(compareToBaseline(undefined, ready).deltaPct).toBeNull();
  });

  it('ist null ohne fertige Baseline', () => {
    const notReady = rollingBaseline([ago(1, 50)], NOW);
    expect(compareToBaseline(44, notReady).deltaPct).toBeNull();
  });
});

describe('describeComparison', () => {
  const ready = rollingBaseline(
    [ago(1, 50), ago(2, 50), ago(3, 50), ago(4, 50), ago(5, 50)],
    NOW,
  );

  it('formuliert eine Abweichung nach unten', () => {
    expect(describeComparison('HRV', compareToBaseline(44, ready))).toBe('HRV 12 % unter deinem Schnitt');
  });

  it('formuliert eine Abweichung nach oben', () => {
    expect(describeComparison('HRV', compareToBaseline(57, ready))).toBe('HRV 14 % über deinem Schnitt');
  });

  it('nennt kleine Abweichungen Rauschen statt Aussage', () => {
    expect(describeComparison('HRV', compareToBaseline(51, ready))).toBe('HRV wie dein Schnitt');
    expect(describeComparison('HRV', compareToBaseline(49, ready))).toBe('HRV wie dein Schnitt');
  });

  it('ist null ohne Vergleichsgrundlage', () => {
    const notReady = rollingBaseline([ago(1, 50)], NOW);
    expect(describeComparison('HRV', compareToBaseline(44, notReady))).toBeNull();
  });
});

describe('describeBaselineProgress', () => {
  it('nennt den Fortschritt', () => {
    const r = rollingBaseline([ago(1, 50), ago(2, 52), ago(3, 48)], NOW);
    expect(describeBaselineProgress(r)).toBe('Baseline wird aufgebaut (3 von 5 Tagen)');
  });
});
