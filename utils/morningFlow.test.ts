// utils/morningFlow.test.ts
// Datums-Strings ohne 'Z'/Offset werden von JS als LOKALE Zeit geparst — .getHours()
// liefert also unabhängig von der Zeitzone des Test-Runners den beabsichtigten Wert
// (dieselbe Konvention wie in healthkitResolvers.test.ts).

import {
  dayKey,
  formatReminderTime,
  isSameDay,
  medianWakeMinutes,
  morningKey,
  needsMorningCheck,
  parseHrvInput,
  suggestReminderTime,
  wakeMinutesOf,
} from './morningFlow';

describe('dayKey / morningKey', () => {
  it('nutzt die lokale Kalenderzeit, nicht UTC', () => {
    // 23:30 lokal: ein UTC-basierter Schlüssel würde hier bereits auf den Folgetag springen.
    expect(dayKey(new Date('2026-12-19T23:30:00'))).toBe('2026-12-19');
    expect(dayKey(new Date('2026-01-05T00:10:00'))).toBe('2026-01-05');
  });

  it('baut den Storage-Schlüssel mit Präfix', () => {
    expect(morningKey(new Date('2026-12-19T08:00:00'))).toBe('morning_2026-12-19');
  });
});

describe('isSameDay', () => {
  it('vergleicht nur den Kalendertag', () => {
    expect(isSameDay(new Date('2026-12-19T06:00:00'), new Date('2026-12-19T22:00:00'))).toBe(true);
    expect(isSameDay(new Date('2026-12-19T23:59:00'), new Date('2026-12-20T00:01:00'))).toBe(false);
  });
});

describe('needsMorningCheck', () => {
  const now = new Date('2026-12-19T07:30:00');

  it('fragt, wenn Schlaf von heute da ist und noch nichts gespeichert wurde', () => {
    expect(needsMorningCheck({
      lastSleepDate: '2026-12-19T06:45:00',
      morningSavedForToday: false,
      now,
    })).toBe(true);
  });

  it('fragt nicht, wenn der Check heute schon gespeichert wurde', () => {
    expect(needsMorningCheck({
      lastSleepDate: '2026-12-19T06:45:00',
      morningSavedForToday: true,
      now,
    })).toBe(false);
  });

  it('fragt nicht, wenn der Schlafeintrag von gestern ist', () => {
    expect(needsMorningCheck({
      lastSleepDate: '2026-12-18T06:45:00',
      morningSavedForToday: false,
      now,
    })).toBe(false);
  });

  it('fragt nicht ohne Schlafeintrag', () => {
    expect(needsMorningCheck({ lastSleepDate: null, morningSavedForToday: false, now })).toBe(false);
    expect(needsMorningCheck({ lastSleepDate: undefined, morningSavedForToday: false, now })).toBe(false);
  });

  it('fragt nicht bei unlesbarem Datum', () => {
    expect(needsMorningCheck({ lastSleepDate: 'kaputt', morningSavedForToday: false, now })).toBe(false);
  });
});

describe('wakeMinutesOf', () => {
  it('rechnet in Minuten seit Mitternacht um', () => {
    expect(wakeMinutesOf('2026-12-19T06:30:00')).toBe(390);
    expect(wakeMinutesOf('2026-12-19T00:00:00')).toBe(0);
  });

  it('verwirft unplausible Aufwachzeiten ab 18:00', () => {
    expect(wakeMinutesOf('2026-12-19T18:00:00')).toBeNull();
    expect(wakeMinutesOf('2026-12-19T21:15:00')).toBeNull();
    expect(wakeMinutesOf('2026-12-19T17:59:00')).toBe(1079);
  });

  it('verwirft unlesbare Werte', () => {
    expect(wakeMinutesOf('keine-zeit')).toBeNull();
  });
});

describe('medianWakeMinutes', () => {
  it('liefert bei ungerader Anzahl den mittleren Wert', () => {
    const times = [
      '2026-12-17T06:00:00', // 360
      '2026-12-18T06:30:00', // 390
      '2026-12-19T07:00:00', // 420
    ];
    expect(medianWakeMinutes(times)).toBe(390);
  });

  it('mittelt bei gerader Anzahl die beiden mittleren Werte', () => {
    const times = [
      '2026-12-16T06:00:00', // 360
      '2026-12-17T06:30:00', // 390
      '2026-12-18T07:00:00', // 420
      '2026-12-19T07:30:00', // 450
    ];
    expect(medianWakeMinutes(times)).toBe(405);
  });

  it('lässt sich von einer verschlafenen Nacht nicht verziehen', () => {
    const times = [
      '2026-12-15T06:00:00',
      '2026-12-16T06:15:00',
      '2026-12-17T06:00:00',
      '2026-12-18T06:15:00',
      '2026-12-19T11:00:00', // Ausreisser
    ];
    // Median 06:15 statt Mittelwert ~07:05
    expect(medianWakeMinutes(times)).toBe(375);
  });

  it('berücksichtigt nur die letzten `limit` Nächte', () => {
    const times = [
      '2026-12-01T09:00:00', // alt, soll rausfallen
      '2026-12-02T09:00:00',
      '2026-12-18T06:00:00',
      '2026-12-19T06:00:00',
    ];
    expect(medianWakeMinutes(times, 2)).toBe(360);
  });

  it('ist null ohne brauchbare Werte', () => {
    expect(medianWakeMinutes([])).toBeNull();
    expect(medianWakeMinutes(['2026-12-19T20:00:00'])).toBeNull();
  });
});

describe('suggestReminderTime', () => {
  it('schlägt Median plus 15 Minuten vor', () => {
    const times = [
      '2026-12-17T06:15:00',
      '2026-12-18T06:30:00',
      '2026-12-19T06:45:00',
    ];
    expect(suggestReminderTime(times)).toEqual({ hour: 6, minute: 45 });
  });

  it('akzeptiert einen anderen Versatz', () => {
    expect(suggestReminderTime(['2026-12-19T07:00:00'], 30)).toEqual({ hour: 7, minute: 30 });
  });

  it('läuft über Mitternacht nicht aus dem Bereich', () => {
    // 23:55 ist als Aufwachzeit unplausibel und fällt raus -> kein Vorschlag
    expect(suggestReminderTime(['2026-12-19T23:55:00'])).toBeNull();
  });

  it('ist null ohne Datenbasis', () => {
    expect(suggestReminderTime([])).toBeNull();
  });

  it('formatiert zweistellig', () => {
    expect(formatReminderTime({ hour: 6, minute: 5 })).toBe('06:05');
    expect(formatReminderTime({ hour: 14, minute: 30 })).toBe('14:30');
  });
});

describe('parseHrvInput', () => {
  it('nimmt ganze Zahlen an', () => {
    expect(parseHrvInput('58')).toBe(58);
  });

  it('rundet Kommazahlen und akzeptiert Komma als Trenner', () => {
    expect(parseHrvInput('58,4')).toBe(58);
    expect(parseHrvInput('58.6')).toBe(59);
  });

  it('lehnt leere und unplausible Eingaben ab', () => {
    expect(parseHrvInput('')).toBeNull();
    expect(parseHrvInput('   ')).toBeNull();
    expect(parseHrvInput('0')).toBeNull();
    expect(parseHrvInput('-5')).toBeNull();
    expect(parseHrvInput('301')).toBeNull();
    expect(parseHrvInput('abc')).toBeNull();
  });
});
