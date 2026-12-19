// utils/dailyAdvice.test.ts
// Jede Regel wird einzeln geprüft, zusätzlich die Prioritätsreihenfolge: bei mehreren
// gleichzeitig zutreffenden Regeln muss die weiter oben stehende gewinnen.

import {
  type AdviceInput,
  buildDailyAdvice,
  HRV_CV_HIGH_PERCENT,
  LOAD_HIGH_PERCENT,
  RECOVERY_HIGH,
  RECOVERY_VERY_LOW,
  SLEEP_DEBT_HIGH_HOURS,
  SLEEP_DEBT_MODERATE_HOURS,
} from './dailyAdvice';
import { MONOTONY_HIGH } from './trainingLoad';

/** Unauffälliger Tag mit vollständiger Datengrundlage. */
const neutral: AdviceInput = {
  recovery: 62,
  hrvDeltaPct: 1,
  hrvBaselineReady: true,
  hrvSkippedToday: false,
  hrvCvPct: 7,
  restingHRDeltaBpm: 0,
  earlyWarningActive: false,
  sleepDebtHours: 0.5,
  monotony: 1.2,
  loadPercent: 100,
  yesterdayTags: [],
  trainedToday: false,
};

describe('Regel 1 — Krankheit', () => {
  it('ergibt immer Ruhe', () => {
    const a = buildDailyAdvice({ ...neutral, yesterdayTags: ['krank'] });
    expect(a.level).toBe('ruhe');
    expect(a.reasons[0].key).toBe('krank');
  });

  it('schlägt auch eine hervorragende Erholung', () => {
    const a = buildDailyAdvice({ ...neutral, recovery: 95, yesterdayTags: ['krank'] });
    expect(a.level).toBe('ruhe');
  });

  it('schlägt auch das Frühwarnsignal', () => {
    const a = buildDailyAdvice({ ...neutral, earlyWarningActive: true, yesterdayTags: ['krank'] });
    expect(a.level).toBe('ruhe');
    expect(a.reasons[0].key).toBe('krank');
  });
});

describe('Regel 2 — Frühwarnsignal', () => {
  it('ergibt Ruhe, wenn die Erholung zusätzlich niedrig ist', () => {
    const a = buildDailyAdvice({ ...neutral, earlyWarningActive: true, recovery: 45 });
    expect(a.level).toBe('ruhe');
  });

  it('ergibt locker, wenn die Erholung noch in Ordnung ist', () => {
    const a = buildDailyAdvice({ ...neutral, earlyWarningActive: true, recovery: 65 });
    expect(a.level).toBe('locker');
  });

  it('nennt HRV und Ruhepuls mit Zahlen', () => {
    const a = buildDailyAdvice({
      ...neutral, earlyWarningActive: true, hrvDeltaPct: -18, restingHRDeltaBpm: 5,
    });
    expect(a.reasons[0].text).toContain('HRV -18 %');
    expect(a.reasons[0].text).toContain('Ruhepuls +5 bpm');
  });

  it('kommt auch ohne Zahlen aus', () => {
    const a = buildDailyAdvice({
      ...neutral, earlyWarningActive: true, hrvDeltaPct: null, restingHRDeltaBpm: null,
    });
    expect(a.reasons[0].text).toBe('HRV niedriger und Ruhepuls höher als dein Schnitt.');
  });

  it('schlägt eine hohe Monotonie', () => {
    const a = buildDailyAdvice({ ...neutral, earlyWarningActive: true, monotony: 2.5, recovery: 45 });
    expect(a.level).toBe('ruhe');
    expect(a.reasons[0].key).toBe('earlyWarning');
  });
});

describe('Regel 3 — sehr niedrige Erholung', () => {
  it('ergibt locker', () => {
    const a = buildDailyAdvice({ ...neutral, recovery: RECOVERY_VERY_LOW - 1 });
    expect(a.level).toBe('locker');
    expect(a.reasons[0].text).toBe('Erholung bei 34 von 100.');
  });

  it('greift genau ab der Schwelle nicht mehr', () => {
    const a = buildDailyAdvice({ ...neutral, recovery: RECOVERY_VERY_LOW });
    expect(a.level).toBe('normal');
  });

  it('schlägt die Monotonie-Regel', () => {
    const a = buildDailyAdvice({ ...neutral, recovery: 20, monotony: 2.5 });
    expect(a.reasons[0].key).toBe('recoveryLow');
  });
});

describe('Regel 4 — Monotonie und Belastung', () => {
  it('ergibt locker bei hoher Monotonie', () => {
    const a = buildDailyAdvice({ ...neutral, monotony: MONOTONY_HIGH });
    expect(a.level).toBe('locker');
    expect(a.reasons.some(r => r.key === 'monotony')).toBe(true);
  });

  it('greift knapp unter der Schwelle nicht', () => {
    const a = buildDailyAdvice({ ...neutral, monotony: MONOTONY_HIGH - 0.1 });
    expect(a.level).toBe('normal');
  });

  it('ergibt locker bei ungewöhnlich hoher Wochenbelastung', () => {
    const a = buildDailyAdvice({ ...neutral, loadPercent: LOAD_HIGH_PERCENT });
    expect(a.level).toBe('locker');
    expect(a.reasons.some(r => r.text.includes(`${LOAD_HIGH_PERCENT} %`))).toBe(true);
  });

  it('nennt beide Gründe, wenn beide zutreffen', () => {
    const a = buildDailyAdvice({ ...neutral, monotony: 2.4, loadPercent: 160 });
    expect(a.reasons.map(r => r.key)).toEqual(expect.arrayContaining(['monotony', 'load']));
  });

  it('schlägt die Schlafschuld-Regel', () => {
    const a = buildDailyAdvice({ ...neutral, monotony: 2.5, sleepDebtHours: 9 });
    expect(a.reasons[0].key).toBe('monotony');
  });
});

describe('Regel 5 — Schlafdefizit', () => {
  it('ergibt locker ab der hohen Schwelle', () => {
    const a = buildDailyAdvice({ ...neutral, sleepDebtHours: SLEEP_DEBT_HIGH_HOURS });
    expect(a.level).toBe('locker');
    expect(a.reasons[0].text).toContain('früher ins Bett');
  });

  it('bleibt bei mittlerem Defizit auf normal, erwähnt es aber', () => {
    const a = buildDailyAdvice({ ...neutral, sleepDebtHours: SLEEP_DEBT_MODERATE_HOURS });
    expect(a.level).toBe('normal');
    expect(a.reasons.some(r => r.key === 'sleepDebtMild')).toBe(true);
  });

  it('erwähnt ein kleines Defizit gar nicht', () => {
    const a = buildDailyAdvice({ ...neutral, sleepDebtHours: 1 });
    expect(a.reasons.some(r => r.key.startsWith('sleepDebt'))).toBe(false);
  });
});

describe('Regel 6 — push', () => {
  it('ergibt push bei hoher Erholung und vollständigen Daten', () => {
    const a = buildDailyAdvice({ ...neutral, recovery: RECOVERY_HIGH, hrvDeltaPct: 8 });
    expect(a.level).toBe('push');
    expect(a.reasons.some(r => r.text.includes('8 % über deinem Schnitt'))).toBe(true);
  });

  it('ergibt kein push, wenn die HRV-Baseline noch fehlt', () => {
    const a = buildDailyAdvice({ ...neutral, recovery: 90, hrvBaselineReady: false });
    expect(a.level).toBe('normal');
    expect(a.limitedData).toBe(true);
  });

  it('ergibt kein push, wenn HRV heute übersprungen wurde', () => {
    const a = buildDailyAdvice({ ...neutral, recovery: 90, hrvSkippedToday: true });
    expect(a.level).toBe('normal');
    expect(a.limitedDataNote).toContain('übersprungen');
  });

  it('ergibt kein push knapp unter der Schwelle', () => {
    const a = buildDailyAdvice({ ...neutral, recovery: RECOVERY_HIGH - 1 });
    expect(a.level).toBe('normal');
  });
});

describe('Regel 7 — normal', () => {
  it('ist der Rückfall für unauffällige Tage', () => {
    const a = buildDailyAdvice(neutral);
    expect(a.level).toBe('normal');
    expect(a.headline).toBe('Normales Training');
  });
});

describe('Dünne Datenlage', () => {
  it('sagt offen, wenn gar keine Erholung vorliegt', () => {
    const a = buildDailyAdvice({ ...neutral, recovery: null });
    expect(a.limitedData).toBe(true);
    expect(a.limitedDataNote).toContain('grobe Einordnung');
    expect(a.level).toBe('normal');
  });

  it('rät ohne Datengrundlage nie zu einer harten Einheit', () => {
    const variants: Partial<AdviceInput>[] = [
      { recovery: null },
      { recovery: 95, hrvBaselineReady: false },
      { recovery: 95, hrvSkippedToday: true },
    ];
    for (const v of variants) {
      expect(buildDailyAdvice({ ...neutral, ...v }).level).not.toBe('push');
    }
  });

  it('liefert immer mindestens einen Grund', () => {
    const a = buildDailyAdvice({
      ...neutral, recovery: null, sleepDebtHours: null, monotony: null,
      loadPercent: null, hrvCvPct: null, hrvDeltaPct: null,
    });
    expect(a.reasons.length).toBeGreaterThanOrEqual(1);
  });
});

describe('Ergänzende Gründe', () => {
  it('nennt eine erhöhte HRV-Schwankung', () => {
    const a = buildDailyAdvice({ ...neutral, hrvCvPct: HRV_CV_HIGH_PERCENT + 1 });
    expect(a.reasons.some(r => r.key === 'hrvCv')).toBe(true);
  });

  it('nennt die Tags von gestern mit Klartext-Namen', () => {
    const a = buildDailyAdvice({ ...neutral, yesterdayTags: ['alkohol', 'koffein_spaet'] });
    expect(a.reasons.some(r => r.text.includes('Alkohol'))).toBe(true);
    expect(a.reasons.some(r => r.text.includes('Koffein spät'))).toBe(true);
  });

  it('nennt nie mehr als drei Gründe', () => {
    const a = buildDailyAdvice({
      ...neutral,
      monotony: 2.6,
      loadPercent: 180,
      sleepDebtHours: 4,
      hrvCvPct: 25,
      yesterdayTags: ['alkohol', 'stress', 'reise'],
    });
    expect(a.reasons.length).toBeLessThanOrEqual(3);
  });
});

describe('Überschriften', () => {
  it('formuliert anders, wenn heute schon trainiert wurde', () => {
    expect(buildDailyAdvice({ ...neutral, yesterdayTags: ['krank'], trainedToday: true }).headline)
      .toBe('Für heute reicht es');
    expect(buildDailyAdvice({ ...neutral, monotony: 2.5, trainedToday: true }).headline)
      .toBe('Den Rest des Tages locker');
    expect(buildDailyAdvice({ ...neutral, recovery: 85, trainedToday: true }).headline)
      .toBe('Es wäre noch Luft für mehr');
  });

  it('nutzt sonst die Standard-Überschriften', () => {
    expect(buildDailyAdvice({ ...neutral, yesterdayTags: ['krank'] }).headline).toBe('Heute Ruhetag');
    expect(buildDailyAdvice({ ...neutral, monotony: 2.5 }).headline).toBe('Heute locker');
    expect(buildDailyAdvice({ ...neutral, recovery: 85 }).headline).toBe('Guter Tag für eine harte Einheit');
  });

  it('bleibt ohne Ausrufezeichen', () => {
    const levels: Partial<AdviceInput>[] = [
      { yesterdayTags: ['krank'] }, { earlyWarningActive: true }, { recovery: 20 },
      { monotony: 2.5 }, { sleepDebtHours: 8 }, { recovery: 85 }, {},
    ];
    for (const v of levels) {
      const a = buildDailyAdvice({ ...neutral, ...v });
      expect(a.headline).not.toContain('!');
      for (const r of a.reasons) expect(r.text).not.toContain('!');
    }
  });
});

describe('Prioritätsreihenfolge insgesamt', () => {
  it('wählt bei allen gleichzeitig zutreffenden Regeln die oberste', () => {
    const everything: AdviceInput = {
      recovery: 20,
      hrvDeltaPct: -25,
      hrvBaselineReady: true,
      hrvSkippedToday: false,
      hrvCvPct: 30,
      restingHRDeltaBpm: 8,
      earlyWarningActive: true,
      sleepDebtHours: 12,
      monotony: 3.0,
      loadPercent: 200,
      yesterdayTags: ['krank', 'alkohol'],
      trainedToday: false,
    };
    expect(buildDailyAdvice(everything).reasons[0].key).toBe('krank');

    const withoutIllness = buildDailyAdvice({ ...everything, yesterdayTags: ['alkohol'] });
    expect(withoutIllness.reasons[0].key).toBe('earlyWarning');

    const withoutWarning = buildDailyAdvice({ ...everything, yesterdayTags: [], earlyWarningActive: false });
    expect(withoutWarning.reasons[0].key).toBe('recoveryLow');

    const withoutLowRecovery = buildDailyAdvice({
      ...everything, yesterdayTags: [], earlyWarningActive: false, recovery: 60,
    });
    expect(withoutLowRecovery.reasons[0].key).toBe('monotony');

    const withoutMonotony = buildDailyAdvice({
      ...everything, yesterdayTags: [], earlyWarningActive: false, recovery: 60,
      monotony: 1.1, loadPercent: 100,
    });
    expect(withoutMonotony.reasons[0].key).toBe('sleepDebt');
  });
});
