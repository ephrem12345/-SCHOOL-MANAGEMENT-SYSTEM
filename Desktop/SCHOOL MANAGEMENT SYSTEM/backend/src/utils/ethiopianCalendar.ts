const ETHIOPIAN_EPOCH = 1723856; // Year 0 JDN epoch aligning 4-year Pagume-6 cycle with year % 4 === 3

export const ETHIOPIAN_MONTHS = [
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
] as const;

export const ETHIOPIAN_MONTHS_AM = [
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
] as const;

export const ETHIOPIAN_MONTHS_OM = [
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
] as const;

export const ETHIOPIAN_MONTHS_TI = [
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
] as const;

export const ETHIOPIAN_MONTHS_BY_LANG: Record<string, readonly string[]> = {
  en: ETHIOPIAN_MONTHS,
  am: ETHIOPIAN_MONTHS_AM,
  om: ETHIOPIAN_MONTHS_OM,
  ti: ETHIOPIAN_MONTHS_TI,
  so: ETHIOPIAN_MONTHS,
  aa: ETHIOPIAN_MONTHS,
  sid: ETHIOPIAN_MONTHS,
};

const ETHIOPIAN_ERA_SUFFIX: Record<string, string> = {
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

export function normalizeLangCode(raw?: unknown): string {
  if (typeof raw !== 'string') return 'en';
  const cleaned = raw.trim().toLowerCase().split(',')[0]?.split(';')[0]?.trim() ?? '';
  if (!cleaned) return 'en';
  const primary = cleaned.split('-')[0] ?? 'en';
  if (/^[a-z]{2,8}(-[a-z0-9]{2,8})?$/i.test(cleaned)) {
    return INTL_LOCALE_BY_LANG[cleaned] ? cleaned : INTL_LOCALE_BY_LANG[primary] ? primary : cleaned;
  }
  return 'en';
}

function gregorianToJdn(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  );
}

export interface EthiopianDate {
  year: number;
  month: number;
  day: number;
  monthName: string;
  monthNameAm: string;
  monthNameLocalized: string;
  formatted: string;
  formattedAm: string;
  formattedLocalized: string;
}

export function gregorianToEthiopian(dateInput: Date | string, lang = 'en'): EthiopianDate {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  // Convert to Africa/Addis_Ababa wall-clock date components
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

  const code = normalizeLangCode(lang);
  const monthName = ETHIOPIAN_MONTHS[month - 1] ?? 'Meskerem';
  const monthNameAm = ETHIOPIAN_MONTHS_AM[month - 1] ?? 'መስከረም';
  const localizedList = ETHIOPIAN_MONTHS_BY_LANG[code] ?? ETHIOPIAN_MONTHS;
  const monthNameLocalized = localizedList[month - 1] ?? monthName;
  const era = ETHIOPIAN_ERA_SUFFIX[code] ?? 'E.C.';
  const sep = code === 'am' || code === 'ti' ? '፣' : ',';

  return {
    year,
    month,
    day,
    monthName,
    monthNameAm,
    monthNameLocalized,
    formatted: `${monthName} ${day}, ${year} E.C.`,
    formattedAm: `${monthNameAm} ${day}፣ ${year} ዓ.ም.`,
    formattedLocalized: `${monthNameLocalized} ${day}${sep} ${year} ${era}`,
  };
}

export function formatGregorianAddis(dateInput: Date | string, lang = 'en'): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const code = normalizeLangCode(lang);
  const locale = INTL_LOCALE_BY_LANG[code] ?? code;
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'Africa/Addis_Ababa',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Addis_Ababa',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(date);
  }
}

export function formatEtbCurrency(amount: number | string, lang = 'en'): string {
  const numeric = typeof amount === 'number' ? amount : Number(amount || 0);
  const code = normalizeLangCode(lang);
  const locale = INTL_LOCALE_BY_LANG[code] ?? 'en-ET';
  const unitLabel = code === 'am' || code === 'ti' ? 'ብር' : 'ETB';
  try {
    const formatted = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number.isFinite(numeric) ? numeric : 0);
    return `${formatted} ${unitLabel}`;
  } catch {
    return `${(Number.isFinite(numeric) ? numeric : 0).toFixed(2)} ${unitLabel}`;
  }
}

export function formatAddisAbabaTimestamp(
  dateInput: Date | string,
  lang = 'en'
): {
  ethiopian: string;
  gregorian: string;
  timeAddis: string;
} {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const code = normalizeLangCode(lang);
  const eth = gregorianToEthiopian(date, code);
  const gregorian = formatGregorianAddis(date, code);
  const timeAddis = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Addis_Ababa',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);

  return {
    ethiopian: code === 'en' ? eth.formatted : eth.formattedLocalized,
    gregorian,
    timeAddis: `${timeAddis} EAT`,
  };
}
