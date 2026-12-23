import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, beforeEach } from 'vitest';
import { changeI18nLanguage, translateApiError, translateKey } from '../lib/i18n';
import { CORE_LANGUAGE_CODES } from '../lib/i18n/types';

const SRC_ROOT = path.resolve(__dirname, '..');

describe('Frontend 401/403 Error Handling & Open Reply Wiring', () => {
  beforeEach(async () => {
    await changeI18nLanguage('en');
  });

  it('preserves specific backend 403 explanations instead of masking them with generic permission errors', async () => {
    await changeI18nLanguage('en');
    const customMsg = 'You are not a participant in this conversation thread.';
    expect(translateApiError('FORBIDDEN', customMsg, 'en')).toBe(customMsg);

    const genericMsg = 'Forbidden: insufficient authorized permissions';
    const detailed = translateApiError('FORBIDDEN', genericMsg, 'en', 'Missing required permission: reports.view');
    expect(detailed).toContain('Access forbidden');
    expect(detailed).toContain('Missing required permission: reports.view');
  });

  it('translates all new authorization & 401 session error codes across all 7 languages', async () => {
    const codes = [
      'UNAUTHENTICATED',
      'SESSION_EXPIRED',
      'FORBIDDEN',
      'THREAD_ACCESS_FORBIDDEN',
      'MESSAGE_SCOPE_FORBIDDEN',
      'PARENT_RECIPIENT_FORBIDDEN',
      'STUDENT_RECIPIENT_FORBIDDEN',
      'STUDENT_SCOPE_FORBIDDEN',
      'CLASS_SCOPE_FORBIDDEN',
      'WORKFLOW_SOD_FORBIDDEN',
      'WORKFLOW_RECIPIENT_FORBIDDEN',
    ];

    for (const lang of CORE_LANGUAGE_CODES) {
      await changeI18nLanguage(lang);
      for (const code of codes) {
        const msg = translateApiError(code, undefined, lang);
        expect(msg.trim().length, `${lang}:${code}`).toBeGreaterThan(5);
        expect(msg).not.toBe(code);
      }
      expect(translateKey('operations:inboxOpenReplyBtn', { lng: lang }).trim().length).toBeGreaterThan(2);
    }
  });

  it('ensures messages inbox, teacher portal, and workflow panel expose Open Reply & 401/403 UI handling', () => {
    const messagesSrc = fs.readFileSync(path.join(SRC_ROOT, 'app/messages/page.tsx'), 'utf8');
    expect(messagesSrc).toContain('inboxOpenReplyBtn');
    expect(messagesSrc).toContain('errorStatus === 401');
    expect(messagesSrc).toContain('errorStatus === 403');
    expect(messagesSrc).toContain('/portals/messages/${msgId}/thread');
    expect(messagesSrc).toContain('/portals/messages/reply');

    const teacherSrc = fs.readFileSync(path.join(SRC_ROOT, 'app/portal/teacher/page.tsx'), 'utf8');
    expect(teacherSrc).toContain('Open Reply');
    expect(teacherSrc).toContain('openMsgThread');
    expect(teacherSrc).toContain('sendMsgReply');
    expect(teacherSrc).toContain('msgError');

    const workflowSrc = fs.readFileSync(path.join(SRC_ROOT, 'components/WorkflowInboxPanel.tsx'), 'utf8');
    expect(workflowSrc).toContain('canRespondToWorkflow');
    expect(workflowSrc).toContain('errStatus === 401');
    expect(workflowSrc).toContain('workflowResponsePlaceholder');
  });
});
