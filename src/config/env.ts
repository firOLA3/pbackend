import dotenv from 'dotenv';

dotenv.config();

const DEFAULT_JWT_SECRET = 'pulsefit_jwt_default_secret';
const DEFAULT_JWT_REFRESH_SECRET = 'pulsefit_refresh_default_secret';

export const ENV = {
  PORT: process.env.PORT ? parseInt(process.env.PORT, 10) : 5000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  MONGODB_USER: process.env.MONGODB_USER || '',
  MONGODB_PASSWORD: process.env.MONGODB_PASSWORD || '',
  MONGODB_CLUSTER: process.env.MONGODB_CLUSTER || '',
  MONGODB_URI: process.env.MONGODB_URI || '',
  MONGODB_DIRECT_URI: process.env.MONGODB_DIRECT_URI || '',
  JWT_SECRET: process.env.JWT_SECRET || DEFAULT_JWT_SECRET,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || DEFAULT_JWT_REFRESH_SECRET,
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
  CLIENT_URL: process.env.CLIENT_URL || 'http://localhost:8081',
  ALLOWED_ORIGINS: (process.env.ALLOWED_ORIGINS || '').trim(),
  GOOGLE_WEB_CLIENT_ID: process.env.GOOGLE_WEB_CLIENT_ID || '',
  GOOGLE_ANDROID_CLIENT_ID: process.env.GOOGLE_ANDROID_CLIENT_ID || '',
  GOOGLE_IOS_CLIENT_ID: process.env.GOOGLE_IOS_CLIENT_ID || '',
  REVENUECAT_SECRET_API_KEY: process.env.REVENUECAT_SECRET_API_KEY || '',
  REVENUECAT_WEBHOOK_AUTH_TOKEN: process.env.REVENUECAT_WEBHOOK_AUTH_TOKEN || '',
  SMTP_HOST: process.env.SMTP_HOST || 'smtp.gmail.com',
  SMTP_PORT: process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : 465,
  SMTP_USER: (process.env.SMTP_USER || '').trim(),
  SMTP_PASS: (process.env.SMTP_PASS || '').replace(/\s+/g, ''),
  EMAIL_FROM: (process.env.EMAIL_FROM || '').trim(),
  CLOUDINARY_CLOUD_NAME: (process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
  CLOUDINARY_API_KEY: (process.env.CLOUDINARY_API_KEY || '').trim(),
  CLOUDINARY_API_SECRET: (process.env.CLOUDINARY_API_SECRET || '').trim(),
  CLOUDINARY_UPLOAD_PRESET: (process.env.CLOUDINARY_UPLOAD_PRESET || '').trim(),
};

/**
 * Validates critical runtime environment configuration before starting in production.
 * Prevents deploying with default development JWT secrets or missing MongoDB settings.
 */
export const requireProductionEnv = (): void => {
  if (ENV.NODE_ENV !== 'production') {
    return;
  }

  const missing: string[] = [];

  if (!ENV.MONGODB_URI && !(ENV.MONGODB_USER && ENV.MONGODB_PASSWORD && ENV.MONGODB_CLUSTER)) {
    missing.push('MONGODB_URI (or MONGODB_USER + MONGODB_PASSWORD + MONGODB_CLUSTER)');
  }
  if (!ENV.JWT_SECRET || ENV.JWT_SECRET === DEFAULT_JWT_SECRET || ENV.JWT_SECRET.length < 32) {
    missing.push('JWT_SECRET (strong secret >= 32 characters)');
  }
  if (
    !ENV.JWT_REFRESH_SECRET ||
    ENV.JWT_REFRESH_SECRET === DEFAULT_JWT_REFRESH_SECRET ||
    ENV.JWT_REFRESH_SECRET.length < 32
  ) {
    missing.push('JWT_REFRESH_SECRET (strong secret >= 32 characters)');
  }

  if (missing.length > 0) {
    throw new Error(
      `Unsafe production configuration. Fix the following environment variables:\n- ${missing.join('\n- ')}`
    );
  }
};
