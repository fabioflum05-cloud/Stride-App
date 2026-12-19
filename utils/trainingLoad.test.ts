// utils/trainingLoad.test.ts

import {
  computeDailyLoads,
  LOAD_BASELINE_MIN_DAYS,
  type LoadContext,
  loadVsBaseline,
  type LoadWorkout,
  monotonyFromLoads,
} from './trainingLoad';

const NOW = new Date('2026-12-19T18:00:00');

function ago(days: number, hours = 10): string {
  const d = new Date(NOW);
  d.setDate(d.getDate() - days);
  d.setHours(hours, 0, 0, 0);
  return d.toISOString();
}

const ctx: LoadContext = { restingHRFor: () => 50, maxHR: 190 };

describe('computeDailyLoads', () => {
  it('nutzt den Score als Intensitätsfaktor', () => {
    const workouts: LoadWorkout[] = [{ date: ago(1), duration: 60, score: 80 }];
    const r = computeDailyLoads(workouts, 7, ctx, NOW);
    const day = r.loads.find(l => l.load > 0);
    expect(day?.load).toBeCloseTo(48, 5); // 60 min * 0.8
    expect(r.countedWorkouts).toBe(1);
  });

  it('rechnet ohne Score per Karvonen %HRR', () => {
    // (150 - 50) / (190 - 50) = 0.714...
    const workouts: LoadWorkout[] = [{ date: ago(1), duration: 60, avgHeartRate: 150 }];
    const r = computeDailyLoads(workouts, 7, ctx, NOW);
    const day = r.loads.find(l => l.load > 0);
    expect(day?.load).toBeCloseTo(60 * (100 / 140), 5);
  });

  it('schliesst Workouts ohne Puls aus und zählt sie getrennt', () => {
    const workouts: LoadWorkout[] = [{ date: ago(1), duration: 60 }];
    const r = computeDailyLoads(workouts, 7, ctx, NOW);
    expect(r.missingHRWorkouts).toBe(1);
    expect(r.countedWorkouts).toBe(0);
    expect(r.loads.every(l => l.load === 0)).toBe(true);
  });

  it('unterscheidet fehlendes Alter von fehlendem Puls', () => {
    const workouts: LoadWorkout[] = [{ date: ago(1), duration: 60, avgHeartRate: 150 }];
    const r = computeDailyLoads(workouts, 7, { restingHRFor: () => 50, maxHR: null }, NOW);
    expect(r.missingAgeWorkouts).toBe(1);
    expect(r.missingHRWorkouts).toBe(0);
  });

  it('führt Ruhetage als 0 und liefert genau `days` Zeilen', () => {
    const r = computeDailyLoads([{ date: ago(1), duration: 60, score: 80 }], 7, ctx, NOW);
    expect(r.loads).toHaveLength(7);
    expect(r.loads.filter(l => l.load === 0)).toHaveLength(6);
  });

  it('summiert mehrere Workouts am selben Tag', () => {
    const workouts: LoadWorkout[] = [
      { date: ago(1, 8), duration: 60, score: 50 },
      { date: ago(1, 18), duration: 30, score: 100 },
    ];
    const r = computeDailyLoads(workouts, 7, ctx, NOW);
    expect(r.loads.find(l => l.load > 0)?.load).toBeCloseTo(30 + 30, 5);
  });

  it('ignoriert Workouts ausserhalb des Fensters', () => {
    const r = computeDailyLoads([{ date: ago(30), duration: 60, score: 80 }], 7, ctx, NOW);
    expect(r.totalWorkouts).toBe(0);
    expect(r.loads.every(l => l.load === 0)).toBe(true);
  });
});

describe('monotonyFromLoads', () => {
  it('ist null bei völlig gleichförmiger Belastung', () => {
    expect(monotonyFromLoads([50, 50, 50, 50]).monotony).toBeNull();
    expect(monotonyFromLoads([50, 50, 50, 50]).strain).toBeNull();
  });

  it('ist hoch, wenn jeden Tag ähnlich viel trainiert wird', () => {
    const r = monotonyFromLoads([50, 52, 48, 51, 49, 50, 50]);
    expect(r.monotony).not.toBeNull();
    expect(r.monotony as number).toBeGreaterThan(2);
  });

  it('ist niedrig bei klarem Wechsel aus harten Tagen und Ruhetagen', () => {
    const r = monotonyFromLoads([100, 0, 90, 0, 110, 0, 0]);
    expect(r.monotony as number).toBeLessThan(1.5);
  });

  it('berechnet Strain als Mittelwert mal Monotonie', () => {
    const loads = [60, 0, 40, 0, 80, 0, 20];
    const r = monotonyFromLoads(loads);
    const mean = loads.reduce((a, b) => a + b, 0) / loads.length;
    expect(r.strain).toBe(Math.round(mean * (r.monotony as number)));
  });

  it('ist null ohne Daten', () => {
    expect(monotonyFromLoads([])).toEqual({ monotony: null, strain: null });
  });
});

describe('loadVsBaseline', () => {
  /** 28 Tage mit konstanter Tageslast. */
  function steadyLoads(perDay: number, days = 28): { date: string; load: number }[] {
    return Array.from({ length: days }, (_, i) => {
      const d = new Date(NOW);
      d.setDate(d.getDate() - (days - 1 - i));
      return { date: d.toISOString().slice(0, 10), load: perDay };
    });
  }

  it('meldet 100 %, wenn die Woche so läuft wie üblich', () => {
    const r = loadVsBaseline(steadyLoads(20), NOW);
    expect(r.ready).toBe(true);
    expect(r.percent).toBe(100);
  });

  it('meldet über 100 %, wenn die aktuelle Woche härter war', () => {
    const loads = steadyLoads(20);
    for (let i = loads.length - 7; i < loads.length; i++) loads[i].load = 40;
    const r = loadVsBaseline(loads, NOW);
    expect(r.percent as number).toBeGreaterThan(130);
  });

  it('meldet unter 100 % in einer Entlastungswoche', () => {
    const loads = steadyLoads(20);
    for (let i = loads.length - 7; i < loads.length; i++) loads[i].load = 5;
    const r = loadVsBaseline(loads, NOW);
    expect(r.percent as number).toBeLessThan(60);
  });

  it('ist nicht bereit mit zu kurzer Historie', () => {
    const r = loadVsBaseline(steadyLoads(20, LOAD_BASELINE_MIN_DAYS - 1), NOW);
    expect(r.ready).toBe(false);
    expect(r.percent).toBeNull();
  });

  it('ist nicht bereit ohne jedes Training', () => {
    const r = loadVsBaseline(steadyLoads(0), NOW);
    expect(r.ready).toBe(false);
    expect(r.percent).toBeNull();
    expect(r.daysOfHistory).toBe(0);
  });

  it('ist nicht bereit ohne Daten', () => {
    const r = loadVsBaseline([], NOW);
    expect(r).toEqual({ percent: null, acute7: 0, usual7: null, daysOfHistory: 0, ready: false });
  });
});
