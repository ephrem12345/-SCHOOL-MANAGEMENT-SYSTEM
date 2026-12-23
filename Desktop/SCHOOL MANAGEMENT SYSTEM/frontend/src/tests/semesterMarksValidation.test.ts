import { describe, expect, it } from 'vitest';
import { translateApiError, type LanguageCode } from '../lib/i18n/engine';

describe('Validation Error Translation & Specific Detail Surfacing', () => {
  it('surfaces explicit detail for VALIDATION_ERROR in English instead of generic fallback', () => {
    const detail = 'Row #1 Homework (0–10): Number must be less than or equal to 10';
    const result = translateApiError('VALIDATION_ERROR', 'Invalid semester marks submission', 'en', detail);
    expect(result).toBe(detail);
  });

  it('preserves localized headline and appends detail for non-English locales', () => {
    const detail = 'Enter at least one student mark before submitting to School Head.';
    const amResult = translateApiError('VALIDATION_ERROR', 'Invalid semester marks', 'am', detail);
    expect(amResult).toContain(`(${detail})`);
    expect(amResult.length).toBeGreaterThan(detail.length);
  });

  it('surfaces specific non-generic serverMessage in English when detail is absent', () => {
    const msg = 'Score 45 exceeds maximum possible score (40).';
    expect(translateApiError('VALIDATION_ERROR', msg, 'en')).toBe(msg);
    expect(translateApiError('VALIDATION_ERROR', 'Validation failed', 'en')).toBe(
      'Please review the highlighted input fields and try again.'
    );
  });

  it('returns localized default VALIDATION_ERROR message across all 7 languages when no details are passed', () => {
    const languages: LanguageCode[] = ['en', 'am', 'om', 'ti', 'so', 'fr', 'ar'];
    for (const lang of languages) {
      const translated = translateApiError('VALIDATION_ERROR', undefined, lang);
      expect(typeof translated).toBe('string');
      expect(translated.trim().length).toBeGreaterThan(0);
    }
  });
});
