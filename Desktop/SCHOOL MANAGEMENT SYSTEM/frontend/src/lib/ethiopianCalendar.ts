import type { LanguageCode } from './i18n/types';

const ETHIOPIAN_EPOCH = 1723856;

const MONTHS_EN = [
  'Meskerem',
  'Tikimt',
  'Hidar',
  'Tahsas',
  'Tir',
  'Yekatit',
  'Megabit',
  'Miazia',
  'Ginbot',
  'Sene',
  'Hamle',
  'Nehase',
  'Pagume',
];

const MONTHS_AM = [
  'መስከረም',
  'ጥቅምት',
  'ኅዳር',
  'ታኅሣሥ',
  'ጥር',
  'የካቲት',
  'መጋቢት',
  'ሚያዝያ',
  'ግንቦት',
  'ሰኔ',
  'ሐምሌ',
  'ነሐሴ',
  'ጳጉሜ',
];

const MONTHS_OM = [
  'Fulbaana',
  'Onkoloolessa',
  'Sadaasa',
  'Muddee',
  'Amajjii',
  'Guraandhala',
  'Bitootessa',
  'Ebla',
  'Caamsaa',
  'Waxabajjii',
  'Adoolessa',
  'Hagayya',
  'Qaammee',
];

const MONTHS_TI = [
  'መስከረም',
  'ጥቅምቲ',
  'ሕዳር',
  'ታሕሳስ',
  'ጥሪ',
  'ለካቲት',
  'መጋቢት',
  'ሚያዝያ',
  'ግንቦት',
  'ሰነ',
  'ሓምለ',
  'ነሓሰ',
  'ጳጉሜን',
];

const MONTHS_BY_LANG: Record<string, readonly string[]> = {
  en: MONTHS_EN,
  am: MONTHS_AM,
  om: MONTHS_OM,
  ti: MONTHS_TI,
  so: MONTHS_EN,
  aa: MONTHS_EN,
  sid: MONTHS_EN,
};

const ERA_BY_LANG: Record<string, string> = {
  en: 'E.C.',
  am: 'ዓ.ም.',
  om: 'B.A.',
  ti: 'ዓ.ም.',
  so: 'E.C.',
  aa: 'E.C.',
  sid: 'E.C.',
};

const INTL_LOCALE_BY_LANG: Record<string, string> = {
  en: 'en-US',
  am: 'am-ET',
  om: 'om-ET',
  ti: 'ti-ET',
  so: 'so-ET',
  aa: 'aa-ET',
  sid: 'sid-ET',
};

function normalizeLang(lang: string): string {
  const c = (lang || 'en').trim().toLowerCase();
  return INTL_LOCALE_BY_LANG[c] ? c : (c.split('-')[0] || 'en');
}

function gregorianToJdn(y: number, m: number, d: number): number {
  const a = Math.floor((14 - m) / 12);
  const year = y + 4800 - a;
  const month = m + 12 * a - 3;
  return (
    d +
    Math.floor((153 * month + 2) / 5) +
    365 * year +
    Math.floor(year / 4) -
    Math.floor(year / 100) +
    Math.floor(year / 400) -
    32045
  );
}

export function formatSchoolDate(
  input: Date | string,
  calendarMode: 'ETHIOPIAN' | 'GREGORIAN',
  lang: LanguageCode
): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return String(input);
  const code = normalizeLang(String(lang));

  if (calendarMode === 'GREGORIAN') {
    const intlLocale = INTL_LOCALE_BY_LANG[code] ?? code;
    try {
      return new Intl.DateTimeFormat(intlLocale, {
        timeZone: 'Africa/Addis_Ababa',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(date);
    } catch {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: 'Africa/Addis_Ababa',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(date);
    }
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Addis_Ababa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const gy = Number(parts.find((p) => p.type === 'year')?.value ?? date.getUTCFullYear());
  const gm = Number(parts.find((p) => p.type === 'month')?.value ?? date.getUTCMonth() + 1);
  const gd = Number(parts.find((p) => p.type === 'day')?.value ?? date.getUTCDate());

  const jdn = gregorianToJdn(gy, gm, gd);
  const r = (jdn - ETHIOPIAN_EPOCH) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const year =
    4 * Math.floor((jdn - ETHIOPIAN_EPOCH) / 1461) +
    Math.floor(r / 365) -
    Math.floor(r / 1460);
  const month = Math.floor(n / 30) + 1;
  const day = (n % 30) + 1;

  const monthList = MONTHS_BY_LANG[code] ?? MONTHS_EN;
  const monthName = monthList[month - 1] ?? MONTHS_EN[month - 1] ?? 'Meskerem';
  const era = ERA_BY_LANG[code] ?? 'E.C.';
  const sep = code === 'am' || code === 'ti' ? '፣' : ',';
  return `${monthName} ${day}${sep} ${year} ${era}`;
}

export function formatAddisTime(input: Date | string): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return '';
  return (
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Addis_Ababa',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date) + ' EAT'
  );
}

export function formatEtbCurrency(amount: number | string, lang: LanguageCode = 'en'): string {
  const numeric = typeof amount === 'number' ? amount : Number(amount || 0);
  const code = normalizeLang(String(lang));
  const intlLocale = INTL_LOCALE_BY_LANG[code] ?? 'en-ET';
  const unit = code === 'am' || code === 'ti' ? 'ብር' : 'ETB';
  try {
    const numStr = new Intl.NumberFormat(intlLocale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number.isFinite(numeric) ? numeric : 0);
    return `${numStr} ${unit}`;
  } catch {
    return `${(Number.isFinite(numeric) ? numeric : 0).toFixed(2)} ${unit}`;
  }
}
