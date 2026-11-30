import bcrypt from 'bcryptjs';
import nodemailer, { type Transporter } from 'nodemailer';
import { ENV } from '../config/env.js';

export interface GeneratedCode {
  rawCode: string;
  codeHash: string;
  expiresAt: Date;
}

/**
 * Generates a secure random 6-digit verification code and its bcrypt hash.
 * Default validity: 15 minutes.
 */
export const generateSixDigitCode = async (validityMinutes = 15): Promise<GeneratedCode> => {
  const codeNumber = Math.floor(100000 + Math.random() * 900000);
  const rawCode = codeNumber.toString();
  const codeHash = await bcrypt.hash(rawCode, 10);
  const expiresAt = new Date(Date.now() + validityMinutes * 60 * 1000);

  return {
    rawCode,
    codeHash,
    expiresAt,
  };
};

/**
 * Verifies if user entered code matches the stored bcrypt hash and is not expired.
 */
export const verifySixDigitCode = async (
  rawCode: string,
  codeHash?: string,
  expiresAt?: Date
): Promise<{ valid: boolean; reason?: string }> => {
  if (!codeHash || !expiresAt) {
    return { valid: false, reason: 'No code was requested or code already used.' };
  }

  if (new Date() > new Date(expiresAt)) {
    return { valid: false, reason: 'Verification code has expired. Please request a new one.' };
  }

  const matches = await bcrypt.compare(rawCode, codeHash);
  if (!matches) {
    return { valid: false, reason: 'Invalid 6-digit verification code.' };
  }

  return { valid: true };
};

export const isSmtpConfigured = (): boolean =>
  Boolean(ENV.SMTP_USER && ENV.SMTP_PASS);

const isSyntheticTestEmail = (email: string): boolean => {
  const lower = email.trim().toLowerCase();
  return lower.endsWith('.test') || lower.endsWith('@example.com');
};

let cachedTransporter: Transporter | null = null;
let cachedTransportKey = '';

const getTransporter = (): Transporter => {
  const key = `${ENV.SMTP_HOST}:${ENV.SMTP_PORT}:${ENV.SMTP_USER}`;
  if (!cachedTransporter || cachedTransportKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host: ENV.SMTP_HOST,
      port: ENV.SMTP_PORT,
      secure: ENV.SMTP_PORT === 465,
      auth: {
        user: ENV.SMTP_USER,
        pass: ENV.SMTP_PASS,
      },
    });
    cachedTransportKey = key;
  }
  return cachedTransporter;
};

const renderCodeEmailHtml = (params: {
  headline: string;
  intro: string;
  code: string;
}): string => `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#F8F9FA; padding:32px 16px;">
    <div style="max-width:480px; margin:0 auto; background:#FFFFFF; border-radius:16px; border:1px solid #EDEDED; overflow:hidden;">
      <div style="background:#FE2E31; padding:20px 24px; color:#FFFFFF;">
        <div style="font-size:20px; font-weight:800; letter-spacing:0.3px;">PulseFit</div>
        <div style="font-size:12px; opacity:0.9; margin-top:2px;">Stronger Body. Better You.</div>
      </div>
      <div style="padding:28px 24px; color:#111111;">
        <h2 style="margin:0 0 10px 0; font-size:20px; font-weight:700;">${params.headline}</h2>
        <p style="margin:0 0 22px 0; font-size:14px; line-height:1.6; color:#5C5C5C;">${params.intro}</p>
        <div style="background:#FFF5F5; border:1px solid #FFD6D6; border-radius:12px; padding:18px; text-align:center; margin-bottom:20px;">
          <div style="font-size:32px; font-weight:800; letter-spacing:8px; color:#D4161A;">${params.code}</div>
        </div>
        <p style="margin:0; font-size:12px; color:#777777;">This code expires in 15 minutes. If you didn’t request it, you can safely ignore this email.</p>
      </div>
    </div>
  </div>
`;

const logConsoleFallback = (params: {
  banner: string;
  to: string;
  subject: string;
  intro: string;
  code: string;
}): void => {
  console.log('\n======================================================');
  console.log(`               ${params.banner}`);
  console.log('======================================================');
  console.log(`To:      ${params.to}`);
  console.log(`Subject: ${params.subject}`);
  console.log(`Body:    ${params.intro}`);
  console.log(`         Your 6-digit code is:`);
  console.log(`                    >>> ${params.code} <<<`);
  console.log(`         This code will expire in 15 minutes.`);
  console.log('======================================================\n');
};

const deliverCodeEmail = async (params: {
  to: string;
  subject: string;
  headline: string;
  intro: string;
  code: string;
  consoleBanner: string;
}): Promise<void> => {
  if (!isSmtpConfigured() || ENV.NODE_ENV === 'test' || isSyntheticTestEmail(params.to)) {
    logConsoleFallback({
      banner: params.consoleBanner,
      to: params.to,
      subject: params.subject,
      intro: params.intro,
      code: params.code,
    });
    return;
  }

  try {
    const transporter = getTransporter();
    const fromAddress = ENV.EMAIL_FROM || `"PulseFit" <${ENV.SMTP_USER}>`;
    await transporter.sendMail({
      from: fromAddress,
      to: params.to,
      subject: params.subject,
      text: `${params.intro}\n\nYour 6-digit PulseFit code is: ${params.code}\nThis code will expire in 15 minutes.`,
      html: renderCodeEmailHtml({
        headline: params.headline,
        intro: params.intro,
        code: params.code,
      }),
    });
  } catch (err: any) {
    console.error('❌ Email delivery failed via SMTP:', err?.message || err);
    const deliveryErr = new Error(
      'Unable to send verification email right now. Check SMTP configuration or try again shortly.'
    );
    (deliveryErr as any).statusCode = 502;
    throw deliveryErr;
  }
};

/**
 * Sends a 6-digit account verification code via Gmail SMTP (or console fallback in dev/tests).
 */
export const sendVerificationEmail = async (email: string, code: string): Promise<void> => {
  await deliverCodeEmail({
    to: email,
    subject: `Your PulseFit Verification Code: ${code}`,
    headline: 'Verify your PulseFit email',
    intro: 'Welcome to PulseFit! Enter this 6-digit verification code to confirm your account.',
    code,
    consoleBanner: '📧 PULSEFIT EMAIL VERIFICATION',
  });
};

/**
 * Sends a 6-digit password reset code via Gmail SMTP (or console fallback in dev/tests).
 */
export const sendPasswordResetEmail = async (email: string, code: string): Promise<void> => {
  await deliverCodeEmail({
    to: email,
    subject: `Your PulseFit Password Reset Code: ${code}`,
    headline: 'Reset your password',
    intro: 'We received a request to reset your PulseFit password. Enter the code below to continue.',
    code,
    consoleBanner: '🔑 PULSEFIT PASSWORD RESET',
  });
};
