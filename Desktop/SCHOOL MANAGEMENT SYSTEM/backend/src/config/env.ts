import dotenv from 'dotenv';

dotenv.config();

const DEFAULT_DEV_MFA_KEY =
  '7f3e9b2c4d8a1f6e0b5c3d9e2a4f8b1c6d0e3f7a9b2c4d8e1f5a3b7c9d0e2f4a';

const configuredMfaKey = process.env.MFA_ENCRYPTION_KEY?.trim() || '';

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 4000),
  frontendOrigin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000',
  databaseUrl: process.env.DATABASE_URL?.trim() || '',
  pgliteDataDir: process.env.PGLITE_DATA_DIR?.trim() || './data/amhsms-pgdata',
  mfaEncryptionKeyHex: configuredMfaKey || DEFAULT_DEV_MFA_KEY,
  usingDefaultDevMfaKey:
    !configuredMfaKey || configuredMfaKey === DEFAULT_DEV_MFA_KEY,
  sessionIdleTimeoutMinutes: Number(
    process.env.SESSION_IDLE_TIMEOUT_MINUTES ?? 15
  ),
  sessionAbsoluteTimeoutMinutes: Number(
    process.env.SESSION_ABSOLUTE_TIMEOUT_MINUTES ?? 480
  ),
  maxConcurrentDirectorSessions: Number(
    process.env.MAX_CONCURRENT_DIRECTOR_SESSIONS ?? 3
  ),
  stepUpWindowMinutes: Number(process.env.STEP_UP_WINDOW_MINUTES ?? 5),
  approvalStepUpThresholdEtb: Number(
    process.env.APPROVAL_STEP_UP_THRESHOLD_ETB ?? 50000
  ),
  schoolTimezone: process.env.SCHOOL_TIMEZONE ?? 'Africa/Addis_Ababa',
  isProduction: process.env.NODE_ENV === 'production',
};

export function getMfaEncryptionKey(): Buffer {
  const runtimeKey = process.env.MFA_ENCRYPTION_KEY?.trim() || '';
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd && (!runtimeKey || runtimeKey === DEFAULT_DEV_MFA_KEY)) {
    throw new Error(
      'MFA_ENCRYPTION_KEY must be explicitly configured in production and must not use the default development key.'
    );
  }

  const hex = runtimeKey || env.mfaEncryptionKeyHex;
  if (/^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, 'hex');
  }
  const utf8 = Buffer.from(hex, 'utf8');
  if (utf8.length >= 32) {
    return utf8.subarray(0, 32);
  }
  throw new Error(
    'MFA_ENCRYPTION_KEY must be at least 32 bytes (or 64 hex characters)'
  );
}

export function assertProductionSecurityConfig(): void {
  if (process.env.NODE_ENV === 'production' || env.isProduction) {
    getMfaEncryptionKey();
  }
}
