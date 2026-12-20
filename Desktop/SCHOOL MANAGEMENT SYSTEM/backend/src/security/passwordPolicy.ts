import argon2 from 'argon2';

const COMPROMISED_PASSWORDS = new Set([
  'password1234',
  'password12345',
  '123456789012',
  '1234567890123',
  'qwerty123456',
  'admin1234567',
  'admin@123456',
  'director1234',
  'director@1234',
  'school123456',
  'amhsms123456',
  'ethiopia1234',
  'aykel1234567',
  'letmein12345',
  'welcome12345',
  'changeme1234',
  'iloveyou1234',
]);

export interface PasswordValidationResult {
  valid: boolean;
  errors: string[];
}

export function validatePasswordStrength(
  password: string,
  context?: { username?: string; email?: string; fullName?: string }
): PasswordValidationResult {
  const errors: string[] = [];

  if (password.length < 12) {
    errors.push('Password must be at least 12 characters long.');
  }
  if (password.length > 128) {
    errors.push('Password must not exceed 128 characters.');
  }

  const lower = password.toLowerCase();
  if (COMPROMISED_PASSWORDS.has(lower)) {
    errors.push('Password matches a commonly compromised password.');
  }

  // Sequential or repeated patterns check
  if (/^(.)\1{5,}$/.test(password) || /(012345|123456|abcdef|qwerty)/i.test(password)) {
    errors.push('Password contains weak sequential or repeated characters.');
  }

  let classes = 0;
  if (/[a-z]/.test(password)) classes++;
  if (/[A-Z]/.test(password)) classes++;
  if (/[0-9]/.test(password)) classes++;
  if (/[^a-zA-Z0-9]/.test(password)) classes++;

  if (classes < 3) {
    errors.push(
      'Password must include at least 3 of: uppercase letters, lowercase letters, numbers, and symbols.'
    );
  }

  if (context?.username && context.username.length >= 3) {
    if (lower.includes(context.username.toLowerCase())) {
      errors.push('Password must not contain your username.');
    }
  }
  if (context?.email) {
    const localPart = context.email.split('@')[0] ?? '';
    if (localPart.length >= 3 && lower.includes(localPart.toLowerCase())) {
      errors.push('Password must not contain your email address.');
    }
  }
  if (context?.fullName) {
    const tokens = context.fullName
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    if (tokens.some((token) => lower.includes(token))) {
      errors.push('Password must not contain parts of your name.');
    }
  }

  return { valid: errors.length === 0, errors };
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifyPassword(
  hash: string,
  password: string
): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}
