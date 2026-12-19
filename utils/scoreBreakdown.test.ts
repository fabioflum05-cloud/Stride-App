// utils/scoreBreakdown.test.ts

import {
  durationScore,
  recoveryBreakdown,
  type RecoveryInput,
  sleepScoreBreakdown,
  type SleepScoreInput,
} from './scoreBreakdown';

function sumContributions(parts: { contribution: number }[]): number {
  return parts.reduce((a, p) => a + p.contribution, 0);
}

describe('recoveryBreakdown', () => {
  const full: RecoveryInput = { hrv: 58, restingHR: 52, sleepHours: 7.2, sleepQuality: 4 };

  it('listet alle drei Komponenten mit ihren Gewichten', () => {
    const r = recoveryBreakdown(full, 60);
    expect(r.components.map(c => c.key)).toEqual(['hrv', 'restingHR', 'sleep']);
    expect(r.components.map(c => c.weight)).toEqual([0.40, 0.25, 0.35]);
    expect(r.coverage).toBeCloseTo(1, 10);
    expect(r.missing).toEqual([]);
  });

  it('meldet fehlendes HRV statt es zu erfinden', () => {
    const r = recoveryBreakdown({ ...full, hrv: null }, 60);
    expect(r.components.map(c => c.key)).toEqual(['restingHR', 'sleep']);
    expect(r.missing).toEqual([{ key: 'hrv', label: 'HRV', reason: 'noch kein HRV heute' }]);
    expect(r.coverage).toBeCloseTo(0.60, 10);
  });

  it('meldet fehlenden Ruhepuls', () => {
    const r = recoveryBreakdown({ ...full, restingHR: null }, 60);
    expect(r.missing.map(m => m.key)).toEqual(['restingHR']);
    expect(r.coverage).toBeCloseTo(0.75, 10);
  });

  it('zeigt fehlende Schlafdaten offen an, statt 0 h zu behaupten', () => {
    const r = recoveryBreakdown({ ...full, sleepHours: 0 }, 60);
    const sleep = r.components.find(c => c.key === 'sleep');
    expect(sleep?.display).toBe('keine Schlafdaten');
  });

  it('nutzt 55 ms als HRV-Basis, wenn keine Baseline vorliegt', () => {
    // (58 / 55) * 80 = 84.4 ; mit Baseline 80: (58/80)*80 = 58
    const withoutBaseline = recoveryBreakdown({ ...full, restingHR: null, sleepHours: 0, sleepQuality: 1 }, null);
    const withBaseline = recoveryBreakdown({ ...full, restingHR: null, sleepHours: 0, sleepQuality: 1 }, 80);
    expect(withoutBaseline.score).toBeGreaterThan(withBaseline.score);
  });

  it('ist 0, wenn gar nichts vorliegt ausser der Schlafkomponente', () => {
    const r = recoveryBreakdown({ hrv: null, restingHR: null, sleepHours: 0, sleepQuality: 1 }, null);
    expect(r.score).toBe(0);
    expect(sumContributions(r.components)).toBe(0);
  });
});

describe('sleepScoreBreakdown', () => {
  const full: SleepScoreInput = {
    schlafMin: 450, tiefZeit: 80, remZeit: 95, hrv: 58, tiefsterPuls: 50, avgPuls: 56,
  };

  it('listet alle fünf Komponenten mit ihren Gewichten', () => {
    const r = sleepScoreBreakdown(full);
    expect(r.components.map(c => c.key)).toEqual(['deep', 'duration', 'rem', 'hrv', 'lowestHR']);
    expect(r.components.map(c => c.weight)).toEqual([0.30, 0.25, 0.20, 0.15, 0.10]);
    expect(r.coverage).toBeCloseTo(1, 10);
  });

  it('legt das Gewicht von fehlendem HRV auf die übrigen Komponenten um', () => {
    const r = sleepScoreBreakdown({ ...full, hrv: null });
    expect(r.coverage).toBeCloseTo(0.85, 10);
    expect(r.missing.map(m => m.key)).toEqual(['hrv']);
  });

  it('erreicht auch ohne HRV und Puls noch 100', () => {
    const perfect = sleepScoreBreakdown({
      schlafMin: 480, tiefZeit: 120, remZeit: 120, hrv: null, tiefsterPuls: null, avgPuls: 0,
    });
    expect(perfect.score).toBe(100);
  });

  it('formatiert Minuten lesbar', () => {
    const r = sleepScoreBreakdown(full);
    expect(r.components.find(c => c.key === 'duration')?.display).toBe('7 h 30 min');
    expect(r.components.find(c => c.key === 'deep')?.display).toBe('1 h 20 min');
  });
});

describe('durationScore', () => {
  it('ist 0 unter 4 h und ab 10 h', () => {
    expect(durationScore(239)).toBe(0);
    expect(durationScore(600)).toBe(0);
    expect(durationScore(700)).toBe(0);
  });

  it('ist 100 im Bereich 7 bis 9 h', () => {
    expect(durationScore(420)).toBe(100);
    expect(durationScore(480)).toBe(100);
    expect(durationScore(540)).toBe(100);
  });

  it('steigt zwischen 4 h und 7 h an', () => {
    expect(durationScore(330)).toBeCloseTo(50, 5);
    expect(durationScore(300)).toBeLessThan(durationScore(360));
  });
});

// ─── Die zentrale Zusage: die angezeigten Beiträge ergeben exakt den Score ─────
describe('Summe der Beiträge entspricht exakt dem Score', () => {
  it('gilt für die Beispielfälle', () => {
    const cases: [RecoveryInput, number | null][] = [
      [{ hrv: 58, restingHR: 52, sleepHours: 7.2, sleepQuality: 4 }, 60],
      [{ hrv: 41, restingHR: 68, sleepHours: 5.0, sleepQuality: 2 }, 55],
      [{ hrv: null, restingHR: 48, sleepHours: 8.4, sleepQuality: 5 }, 60],
      [{ hrv: 90, restingHR: null, sleepHours: 6.1, sleepQuality: 3 }, 70],
      [{ hrv: 33, restingHR: 79, sleepHours: 3.3, sleepQuality: 1 }, 40],
    ];
    for (const [input, baseline] of cases) {
      const r = recoveryBreakdown(input, baseline);
      expect(sumContributions(r.components)).toBe(r.score);
    }
  });

  it('gilt über ein breites Raster von Erholungs-Eingaben', () => {
    for (let hrv = 20; hrv <= 120; hrv += 7) {
      for (let rhr = 38; rhr <= 85; rhr += 5) {
        for (let hours = 0; hours <= 10; hours += 1.3) {
          for (let quality = 1; quality <= 5; quality += 1) {
            const r = recoveryBreakdown({ hrv, restingHR: rhr, sleepHours: hours, sleepQuality: quality }, 57);
            expect(sumContributions(r.components)).toBe(r.score);
          }
        }
      }
    }
  });

  it('gilt auch, wenn Komponenten fehlen', () => {
    for (let hours = 0; hours <= 10; hours += 0.7) {
      for (const hrv of [null, 45, 72]) {
        for (const rhr of [null, 50, 66]) {
          const r = recoveryBreakdown({ hrv, restingHR: rhr, sleepHours: hours, sleepQuality: 3 }, 57);
          expect(sumContributions(r.components)).toBe(r.score);
        }
      }
    }
  });

  it('gilt über ein breites Raster von Schlaf-Eingaben', () => {
    for (let min = 0; min <= 660; min += 37) {
      for (let deep = 0; deep <= 140; deep += 31) {
        for (let rem = 0; rem <= 160; rem += 43) {
          for (const hrv of [null, 38, 64, 95]) {
            for (const puls of [null, 42, 58, 70]) {
              const r = sleepScoreBreakdown({
                schlafMin: min, tiefZeit: deep, remZeit: rem, hrv, tiefsterPuls: puls, avgPuls: 55,
              });
              expect(sumContributions(r.components)).toBe(r.score);
            }
          }
        }
      }
    }
  });
});
