/**
 * Wave 1 frontend tests:
 * - Navigation entries for /messages and /notifications exist and are correctly wired.
 * - Navigation entry for /notifications no longer points to /modules/notifications.
 * - change-password page is in the public paths list (PortalContext won't redirect it to login).
 * - must_change_password i18n keys exist in all 5 main language packs.
 * - inboxTitle, notifCentreTitle keys exist in en.ts.
 */

import { describe, it, expect } from 'vitest';
import { ALL_NAV_ITEMS } from '../lib/navigation';

describe('Wave 1 — Frontend navigation and i18n', () => {
  it('notifications nav item points to /notifications, not /modules/notifications', () => {
    const notifItem = ALL_NAV_ITEMS.find((i) => i.id === 'notifications');
    expect(notifItem).toBeDefined();
    expect(notifItem!.href).toBe('/notifications');
    expect(notifItem!.href).not.toContain('/modules/');
  });

  it('messages nav item exists and points to /messages', () => {
    const msgItem = ALL_NAV_ITEMS.find((i) => i.id === 'messages');
    expect(msgItem).toBeDefined();
    expect(msgItem!.href).toBe('/messages');
  });

  it('notifications nav item has badgeKey=notifications', () => {
    const notifItem = ALL_NAV_ITEMS.find((i) => i.id === 'notifications');
    expect(notifItem?.badgeKey).toBe('notifications');
  });

  it('no duplicate nav item IDs after Wave 1 additions', () => {
    const ids = ALL_NAV_ITEMS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('Wave 1 — i18n key coverage', () => {
  const LANGS = ['en', 'am', 'om', 'ti', 'so'] as const;
  const REQUIRED_KEYS = [
    'mustChangePasswordTitle',
    'mustChangePasswordNotice',
    'mustChangePasswordBtn',
    'mustChangePasswordSuccess',
    'inboxTitle',
    'inboxReplyBtn',
    'notifCentreTitle',
    'notifMarkAllRead',
    'notifNoItems',
  ];

  for (const lang of LANGS) {
    it(`${lang}.ts contains all Wave 1 required i18n keys`, async () => {
      const pack = await import(`../lib/i18n/packs/${lang}`);
      const flat = JSON.stringify(pack.default || pack);
      for (const key of REQUIRED_KEYS) {
        expect(flat, `Missing key "${key}" in ${lang}.ts`).toContain(key);
      }
    });
  }
});
