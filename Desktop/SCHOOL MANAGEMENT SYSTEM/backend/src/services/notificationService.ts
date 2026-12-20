/**
 * Notification Delivery Service — Phase 5
 *
 * Channels:
 *  - IN_APP  : always available, persists to notification_deliveries table
 *  - EMAIL   : uses SMTP via nodemailer if SMTP_HOST is configured
 *  - SMS     : uses Africa's Talking API if AT_API_KEY is configured
 *
 * Any channel with no credentials configured logs the notification as SKIPPED
 * and returns false. It never claims delivery unless a real provider confirmed.
 */
import type { DbClient } from '../db/connection.js';

// ── Provider configuration from environment ──────────────────────────────────
function getSmtpConfig() {
  const host = process.env.SMTP_HOST?.trim() ?? '';
  const port = Number(process.env.SMTP_PORT ?? 587);
  const user = process.env.SMTP_USER?.trim() ?? '';
  const pass = process.env.SMTP_PASS?.trim() ?? '';
  const from = process.env.SMTP_FROM?.trim() ?? 'noreply@amhsms.local';
  return { host, port, user, pass, from, configured: !!(host && user && pass) };
}

function getAtConfig() {
  const apiKey = process.env.AT_API_KEY?.trim() ?? '';
  const username = process.env.AT_USERNAME?.trim() ?? 'sandbox';
  const senderId = process.env.AT_SENDER_ID?.trim() ?? '';
  return { apiKey, username, senderId, configured: !!apiKey };
}

export interface NotificationPayload {
  schoolId: string;
  recipientUserId?: string;
  recipientEmail?: string;
  recipientPhone?: string;
  channel: 'EMAIL' | 'SMS' | 'IN_APP';
  subject?: string;
  body: string;
  templateKey?: string;
}

/**
 * Queue + attempt immediate delivery for one notification.
 * Returns the delivery record id.
 */
export async function sendNotification(
  db: DbClient,
  payload: NotificationPayload
): Promise<{ id: string; status: 'SENT' | 'FAILED' | 'SKIPPED' | 'PENDING' }> {
  const { schoolId, recipientUserId, recipientEmail, recipientPhone, channel, subject, body, templateKey } = payload;

  // Insert initial PENDING record
  const insRow = await db.query<{ id: string }>(
    `INSERT INTO notification_deliveries
       (school_id, recipient_user_id, recipient_email, recipient_phone, channel, subject, body, template_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [
      schoolId,
      recipientUserId ?? null,
      recipientEmail ?? null,
      recipientPhone ?? null,
      channel,
      subject ?? '',
      body,
      templateKey ?? 'generic',
    ]
  );
  const deliveryId = insRow.rows[0]!.id;

  let finalStatus: 'SENT' | 'FAILED' | 'SKIPPED' = 'SKIPPED';
  let providerResponse = '';

  try {
    if (channel === 'IN_APP') {
      // In-app: persisted in DB, frontend polls — always succeeds
      finalStatus = 'SENT';
      providerResponse = 'in-app record persisted';
    } else if (channel === 'EMAIL') {
      const smtp = getSmtpConfig();
      if (!smtp.configured || !recipientEmail) {
        finalStatus = 'SKIPPED';
        providerResponse = smtp.configured ? 'No recipient email' : 'SMTP not configured (set SMTP_HOST, SMTP_USER, SMTP_PASS)';
      } else {
        // Dynamic import so nodemailer is optional
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const nodemailer = await import('nodemailer' as any).catch(() => null) as any;
        if (!nodemailer) {
          finalStatus = 'SKIPPED';
          providerResponse = 'nodemailer package not installed';
        } else {
          const transporter = (nodemailer.default ?? nodemailer).createTransport({
            host: smtp.host,
            port: smtp.port,
            secure: smtp.port === 465,
            auth: { user: smtp.user, pass: smtp.pass },
          });
          const info = await transporter.sendMail({
            from: smtp.from,
            to: recipientEmail,
            subject: subject ?? 'AMHSMS Notification',
            text: body,
          });
          finalStatus = 'SENT';
          providerResponse = `messageId=${info.messageId}`;
        }
      }
    } else if (channel === 'SMS') {
      const at = getAtConfig();
      if (!at.configured || !recipientPhone) {
        finalStatus = 'SKIPPED';
        providerResponse = at.configured ? 'No recipient phone' : 'Africa\'s Talking not configured (set AT_API_KEY, AT_USERNAME)';
      } else {
        // Dynamic import — optional package
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const AfricasTalking = await import('africastalking' as any).catch(() => null) as any;
        if (!AfricasTalking) {
          finalStatus = 'SKIPPED';
          providerResponse = 'africastalking package not installed';
        } else {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-call
          const atClient = (AfricasTalking.default ?? AfricasTalking)({ apiKey: at.apiKey, username: at.username });
          const result = await atClient.SMS.send({
            to: [recipientPhone],
            message: body,
            ...(at.senderId ? { from: at.senderId } : {}),
          });
          finalStatus = 'SENT';
          providerResponse = JSON.stringify(result).substring(0, 300);
        }
      }
    }
  } catch (err) {
    finalStatus = 'FAILED';
    providerResponse = err instanceof Error ? err.message : String(err);
  }

  // Update delivery record
  await db.query(
    `UPDATE notification_deliveries
     SET status = $1, provider_response = $2, sent_at = $3
     WHERE id = $4`,
    [finalStatus, providerResponse, finalStatus === 'SENT' ? new Date().toISOString() : null, deliveryId]
  );

  return { id: deliveryId, status: finalStatus };
}

/**
 * Attempt to resend FAILED / SKIPPED notifications (max 3 retries).
 */
export async function retryPendingNotifications(db: DbClient): Promise<number> {
  const rows = await db.query<{
    id: string; school_id: string; recipient_user_id: string | null;
    recipient_email: string | null; recipient_phone: string | null;
    channel: 'EMAIL' | 'SMS' | 'IN_APP'; subject: string; body: string;
    template_key: string; retry_count: number;
  }>(
    `SELECT * FROM notification_deliveries
     WHERE status IN ('PENDING','FAILED') AND retry_count < 3
     ORDER BY scheduled_at LIMIT 50`
  );

  let sent = 0;
  for (const row of rows.rows) {
    await db.query(
      `UPDATE notification_deliveries SET retry_count = retry_count + 1 WHERE id = $1`,
      [row.id]
    );
    const result = await sendNotification(db, {
      schoolId: row.school_id,
      recipientUserId: row.recipient_user_id ?? undefined,
      recipientEmail: row.recipient_email ?? undefined,
      recipientPhone: row.recipient_phone ?? undefined,
      channel: row.channel,
      subject: row.subject,
      body: row.body,
      templateKey: row.template_key,
    });
    if (result.status === 'SENT') sent++;
  }
  return sent;
}
