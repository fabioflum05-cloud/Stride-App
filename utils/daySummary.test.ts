// utils/daySummary.test.ts

import { buildDaySummary, type DaySummaryInput } from './daySummary';

const base: DaySummaryInput = {
  sleepScore: 70, recovery: 60, loadPercent: 100, morningPending: false,
};

describe('buildDaySummary — Hauptbefund aus der Erholung', () => {
  it('meldet gute Erholung ab 75', () => {
    expect(buildDaySummary({ ...base, recovery: 75 })).toBe('Du bist heute gut erholt.');
    expect(buildDaySummary({ ...base, recovery: 92 })).toBe('Du bist heute gut erholt.');
  });

  it('meldet Mittelfeld ab 50', () => {
    expect(buildDaySummary({ ...base, recovery: 50 })).toBe('Deine Erholung liegt heute im Mittelfeld.');
    expect(buildDaySummary({ ...base, recovery: 74 })).toBe('Deine Erholung liegt heute im Mittelfeld.');
  });

  it('meldet gedämpfte Erholung ab 35', () => {
    expect(buildDaySummary({ ...base, recovery: 35 })).toBe('Deine Erholung ist heute gedämpft.');
    expect(buildDaySummary({ ...base, recovery: 49 })).toBe('Deine Erholung ist heute gedämpft.');
  });

  it('meldet kaum Erholung unter 35', () => {
    expect(buildDaySummary({ ...base, recovery: 34 })).toBe('Dein Körper ist heute kaum erholt.');
    expect(buildDaySummary({ ...base, recovery: 0 })).toBe('Dein Körper ist heute kaum erholt.');
  });
});

describe('buildDaySummary — Ersatz über den Schlaf', () => {
  it('nutzt den Schlaf, wenn keine Erholung vorliegt', () => {
    expect(buildDaySummary({ ...base, recovery: null, sleepScore: 80 })).toBe('Die Nacht war gut.');
  });

  it('stuft den Schlaf dreifach ab', () => {
    expect(buildDaySummary({ ...base, recovery: null, sleepScore: 75 })).toBe('Die Nacht war gut.');
    expect(buildDaySummary({ ...base, recovery: null, sleepScore: 60 })).toBe('Die Nacht war okay.');
    expect(buildDaySummary({ ...base, recovery: null, sleepScore: 30 })).toBe('Die Nacht war kurz oder unruhig.');
  });
});

describe('buildDaySummary — Zusatz aus der Wochenbelastung', () => {
  it('hängt harte Wochen an', () => {
    expect(buildDaySummary({ ...base, recovery: 80, loadPercent: 130 }))
      .toBe('Du bist heute gut erholt, deine Woche war deutlich härter als üblich.');
  });

  it('hängt ruhige Wochen an', () => {
    expect(buildDaySummary({ ...base, recovery: 80, loadPercent: 70 }))
      .toBe('Du bist heute gut erholt, deine Woche war ruhiger als üblich.');
  });

  it('schweigt bei normaler Belastung', () => {
    expect(buildDaySummary({ ...base, recovery: 80, loadPercent: 100 })).toBe('Du bist heute gut erholt.');
    expect(buildDaySummary({ ...base, recovery: 80, loadPercent: 129 })).toBe('Du bist heute gut erholt.');
    expect(buildDaySummary({ ...base, recovery: 80, loadPercent: 71 })).toBe('Du bist heute gut erholt.');
  });

  it('schweigt bei unbekannter Belastung', () => {
    expect(buildDaySummary({ ...base, recovery: 80, loadPercent: null })).toBe('Du bist heute gut erholt.');
  });
});

describe('buildDaySummary — fehlende Daten', () => {
  it('sagt offen, wenn gar nichts vorliegt', () => {
    expect(buildDaySummary({ sleepScore: null, recovery: null, loadPercent: null, morningPending: false }))
      .toBe('Noch keine Werte für heute.');
  });

  it('verweist auf den offenen Morgen-Check', () => {
    expect(buildDaySummary({ sleepScore: null, recovery: null, loadPercent: null, morningPending: true }))
      .toBe('Für heute fehlen noch Werte — der Morgen-Check dauert keine 20 Sekunden.');
  });

  it('nennt die Belastung auch ohne Tageswerte', () => {
    expect(buildDaySummary({ sleepScore: null, recovery: null, loadPercent: 150, morningPending: false }))
      .toBe('Noch keine Werte für heute, deine Woche war deutlich härter als üblich.');
  });

  it('weist auf das fehlende HRV hin, wenn nur der Schlaf da ist', () => {
    expect(buildDaySummary({ sleepScore: 80, recovery: null, loadPercent: 100, morningPending: true }))
      .toBe('Die Nacht war gut. HRV fehlt noch — trag den Morgen-Check ein.');
  });

  it('erwähnt den Morgen-Check nicht mehr, sobald die Erholung steht', () => {
    expect(buildDaySummary({ sleepScore: 80, recovery: 70, loadPercent: 100, morningPending: true }))
      .toBe('Deine Erholung liegt heute im Mittelfeld.');
  });
});

describe('buildDaySummary — Form', () => {
  it('endet immer mit einem Punkt und enthält kein Ausrufezeichen', () => {
    const inputs: DaySummaryInput[] = [
      { sleepScore: 90, recovery: 90, loadPercent: 200, morningPending: false },
      { sleepScore: 10, recovery: 10, loadPercent: 10, morningPending: true },
      { sleepScore: null, recovery: null, loadPercent: null, morningPending: false },
      { sleepScore: 55, recovery: null, loadPercent: 100, morningPending: false },
    ];
    for (const i of inputs) {
      const s = buildDaySummary(i);
      expect(s.endsWith('.')).toBe(true);
      expect(s).not.toContain('!');
    }
  });
});
