// The days of a month, in whole weeks.

/** `month` is `yyyy-MM`; `first` is the day a week starts on, 1 for Monday up to 7 for Sunday. */
export function weeksOf(month: string, first: number): string[][] {
  const [year, number] = month.split('-').map(Number);
  const start = new Date(Date.UTC(year, number - 1, 1));
  start.setUTCDate(1 - ((start.getUTCDay() - (first % 7) + 7) % 7));
  const weeks: string[][] = [];
  const day = start;
  do {
    weeks.push(Array.from({ length: 7 }, () => {
      const text = day.toISOString().slice(0, 10);
      day.setUTCDate(day.getUTCDate() + 1);
      return text;
    }));
  } while (day.toISOString().slice(0, 7) === month);
  return weeks;
}

export function monthAfter(month: string, by: number): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

export const isMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
