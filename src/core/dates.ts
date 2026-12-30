// Dates are edited as wall-clock time in the site's time zone (`frontMatter.global.timezone`)
// and written in the site's format. The browser's own zone never takes part, so a date-only
// field can't slip to the day before.

import { isValid, parse, parseISO } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

export interface DateOptions {
  format?: string;
  timezone: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const HAS_ZONE = /(Z|[+-]\d{2}:?\d{2})$/;

/** `YYYY` and `DD` as people write them, for a library that means something else by it. */
export const tokens = (f: string) => f.replace(/YYYY/g, 'yyyy').replace(/DD/g, 'dd');

/** Whether it is the name of a time zone, such as Europe/Brussels. */
export function isTimeZone(name: string): boolean {
  try {
    return !!new Intl.DateTimeFormat('en', { timeZone: name });
  } catch {
    return false;
  }
}

export function parseDate(value: unknown, { format, timezone }: DateOptions): Date | null {
  if (value instanceof Date) {
    return isValid(value) ? value : null;
  }
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  const text = value.trim().replace(/^(\d{4}-\d{2}-\d{2}) (?=\d)/, '$1T').replace(/ (?=[+-]\d{2}:?\d{2}$)/, '');
  const iso = parseISO(text);
  if (isValid(iso)) {
    return DATE_ONLY.test(text) || !HAS_ZONE.test(text) ? fromZonedTime(text, timezone) : iso;
  }
  if (format) {
    try {
      const custom = parse(value.trim(), tokens(format), new Date(2000, 0, 1));
      if (isValid(custom)) {
        return /[xXzO]/.test(format) ? custom : fromZonedTime(custom, timezone);
      }
    } catch {
      // An invalid format in the settings: fall through to "can't read this".
    }
  }
  return null;
}

/** Whether the field stores a day without a time. */
export function isDateOnly(value: unknown, format?: string): boolean {
  return format ? !/[hHkKmsSaBbtT]/.test(tokens(format).replace(/'[^']*'/g, '').replace(/M/g, '')) : typeof value === 'string' && DATE_ONLY.test(value);
}

export function toInput(date: Date, dateOnly: boolean, timezone: string): string {
  return formatInTimeZone(date, timezone, dateOnly ? 'yyyy-MM-dd' : "yyyy-MM-dd'T'HH:mm");
}

/** `input` is the value of a date or datetime-local input. */
export function fromInput(input: string, previous: unknown, options: DateOptions): string {
  return formatDate(fromZonedTime(input, options.timezone), previous, options);
}

export function formatDate(date: Date, previous: unknown, { format, timezone }: DateOptions): string {
  if (format) {
    try {
      return formatInTimeZone(date, timezone, tokens(format));
    } catch {
      // A format that can't be used: written as without one.
    }
  }
  return isDateOnly(previous) ? formatInTimeZone(date, timezone, 'yyyy-MM-dd') : date.toISOString();
}
