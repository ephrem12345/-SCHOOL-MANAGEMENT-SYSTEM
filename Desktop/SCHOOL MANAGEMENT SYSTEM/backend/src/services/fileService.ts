import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { type DbClient } from '../db/connection.js';
import { appendAuditLog } from './auditService.js';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const UPLOAD_ROOT = path.resolve('data/uploads');

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
]);

function verifyMagicBytes(mime: string, buf: Buffer): boolean {
  if (buf.length === 0) return false;
  if (mime === 'application/pdf') {
    return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (mime === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  if (mime === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mime === 'text/plain') {
    // Reject binary control bytes and embedded script tags in plain text attachments
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    if (sample.includes(0x00)) return false;
    const text = sample.toString('utf8');
    return !/<script[\s>]/i.test(text);
  }
  return false;
}

export class FileValidationError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message);
  }
}

export async function saveValidatedAttachment(
  db: DbClient,
  input: {
    schoolId: string;
    ownerUserId: string;
    actorUsername: string;
    actorRole: string;
    originalName: string;
    mimeType: string;
    contentBase64: string;
    classification?: 'PUBLIC' | 'INTERNAL' | 'RESTRICTED' | 'CONFIDENTIAL';
    entityType: string;
    entityId?: string;
    ipAddress?: string;
    userAgent?: string;
  }
) {
  const mime = input.mimeType.trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    throw new FileValidationError(
      'Unsupported file type. Allowed formats: PDF, PNG, JPEG, WEBP, or clean TXT.',
      415
    );
  }

  const sanitizedName = path
    .basename(input.originalName)
    .replace(/[^\w.\- ()]/g, '_')
    .slice(0, 120);
  if (!sanitizedName || sanitizedName.startsWith('.')) {
    throw new FileValidationError('Invalid filename');
  }

  const cleanB64 = input.contentBase64.replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    throw new FileValidationError(
      `Attachment must be between 1 byte and ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`
    );
  }

  if (!verifyMagicBytes(mime, buffer)) {
    throw new FileValidationError(
      'File signature does not match declared MIME type or contains unsafe content.',
      400
    );
  }

  const sha256Hex = crypto.createHash('sha256').update(buffer).digest('hex');
  const ext =
    mime === 'application/pdf'
      ? '.pdf'
      : mime === 'image/png'
        ? '.png'
        : mime === 'image/jpeg'
          ? '.jpg'
          : mime === 'image/webp'
            ? '.webp'
            : '.txt';
  const storageName = `${crypto.randomUUID()}${ext}`;

  await fs.mkdir(UPLOAD_ROOT, { recursive: true });
  const targetPath = path.resolve(UPLOAD_ROOT, storageName);
  if (!targetPath.startsWith(UPLOAD_ROOT + path.sep)) {
    throw new FileValidationError('Invalid target storage path', 400);
  }

  await fs.writeFile(targetPath, buffer);

  const rowRes = await db.query<{
    id: string;
    original_name: string;
    mime_type: string;
    size_bytes: number;
    sha256_hex: string;
    created_at: string;
  }>(
    `INSERT INTO stored_files (
       school_id, owner_user_id, original_name, storage_name, mime_type,
       size_bytes, sha256_hex, classification, entity_type, entity_id
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, original_name, mime_type, size_bytes, sha256_hex, created_at`,
    [
      input.schoolId,
      input.ownerUserId,
      sanitizedName,
      storageName,
      mime,
      buffer.length,
      sha256Hex,
      input.classification ?? 'INTERNAL',
      input.entityType,
      input.entityId ?? '',
    ]
  );

  await appendAuditLog(db, {
    schoolId: input.schoolId,
    actorId: input.ownerUserId,
    actorUsername: input.actorUsername,
    actorRole: input.actorRole,
    action: 'VALIDATED_FILE_UPLOADED',
    resourceType: 'stored_files',
    resourceId: rowRes.rows[0]!.id,
    outcome: 'SUCCESS',
    classification: input.classification ?? 'INTERNAL',
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    metadata: { mime, sizeBytes: buffer.length, entityType: input.entityType },
  });

  return rowRes.rows[0]!;
}

export async function readSafeStoredFile(storageName: string): Promise<Buffer> {
  const safeName = path.basename(storageName);
  const fullPath = path.resolve(UPLOAD_ROOT, safeName);
  if (!fullPath.startsWith(UPLOAD_ROOT + path.sep)) {
    throw new FileValidationError('Path traversal rejected', 400);
  }
  return fs.readFile(fullPath);
}
