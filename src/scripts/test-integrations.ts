import crypto from 'node:crypto';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import { connectDB } from '../config/db.js';
import { ENV } from '../config/env.js';
import {
  hasSignedCloudinaryConfig,
  hasUnsignedCloudinaryConfig,
} from '../utils/media.util.js';

// 1x1 transparent PNG base64 for lightweight upload probe
const TINY_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const probeMongo = async (): Promise<boolean> => {
  try {
    await connectDB();
    const ok = mongoose.connection.readyState === 1;
    console.log(ok ? '✅ MongoDB Atlas: connected' : '❌ MongoDB Atlas: not connected');
    return ok;
  } catch (err: any) {
    console.error('❌ MongoDB Atlas failed:', err?.message || err);
    return false;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
};

const probeSmtp = async (): Promise<boolean> => {
  if (!ENV.SMTP_USER || !ENV.SMTP_PASS) {
    console.log('⚠️ Gmail SMTP: skipped (SMTP_USER or SMTP_PASS not set)');
    return false;
  }

  try {
    const transporter = nodemailer.createTransport({
      host: ENV.SMTP_HOST,
      port: ENV.SMTP_PORT,
      secure: ENV.SMTP_PORT === 465,
      auth: { user: ENV.SMTP_USER, pass: ENV.SMTP_PASS },
    });
    await transporter.verify();
    console.log('✅ Gmail SMTP: verified');
    return true;
  } catch (err: any) {
    console.error('❌ Gmail SMTP failed:', err?.message || err);
    return false;
  }
};

const probeCloudinary = async (): Promise<boolean> => {
  if (!ENV.CLOUDINARY_CLOUD_NAME) {
    console.log('⚠️ Cloudinary: skipped (CLOUDINARY_CLOUD_NAME not set)');
    return false;
  }

  if (hasSignedCloudinaryConfig()) {
    const publicId = `probe_${Date.now()}`;
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = 'pulsefit/avatars';
    const sortedQuery = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}`;
    const signature = crypto
      .createHash('sha1')
      .update(`${sortedQuery}${ENV.CLOUDINARY_API_SECRET}`)
      .digest('hex');

    const form = new FormData();
    form.append('file', TINY_PNG_DATA_URI);
    form.append('api_key', ENV.CLOUDINARY_API_KEY);
    form.append('folder', folder);
    form.append('public_id', publicId);
    form.append('timestamp', String(timestamp));
    form.append('signature', signature);

    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(ENV.CLOUDINARY_CLOUD_NAME)}/image/upload`,
      { method: 'POST', body: form, signal: AbortSignal.timeout(12000) }
    );
    const body = (await res.json().catch(() => null)) as any;

    if (res.ok && body?.secure_url) {
      // Clean up probe image
      const destroyTs = Math.floor(Date.now() / 1000);
      const fullPublicId = `${folder}/${publicId}`;
      const destroySig = crypto
        .createHash('sha1')
        .update(`invalidate=true&public_id=${fullPublicId}&timestamp=${destroyTs}${ENV.CLOUDINARY_API_SECRET}`)
        .digest('hex');
      const destroyForm = new FormData();
      destroyForm.append('public_id', fullPublicId);
      destroyForm.append('invalidate', 'true');
      destroyForm.append('api_key', ENV.CLOUDINARY_API_KEY);
      destroyForm.append('timestamp', String(destroyTs));
      destroyForm.append('signature', destroySig);
      await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(ENV.CLOUDINARY_CLOUD_NAME)}/image/destroy`,
        { method: 'POST', body: destroyForm, signal: AbortSignal.timeout(8000) }
      ).catch(() => {});

      console.log('✅ Cloudinary (signed): upload + cleanup OK');
      return true;
    }

    console.error(`❌ Cloudinary (signed): HTTP ${res.status} — ${body?.error?.message || 'upload rejected'}`);
    if (res.status === 403) {
      console.log(
        '   💡 Fix in Cloudinary Console: verify account email if new, open Settings -> API Keys and create/select a full-access (Admin) key, OR create an Unsigned Upload Preset and set CLOUDINARY_UPLOAD_PRESET.'
      );
    }
  }

  if (hasUnsignedCloudinaryConfig()) {
    const form = new FormData();
    form.append('file', TINY_PNG_DATA_URI);
    form.append('upload_preset', ENV.CLOUDINARY_UPLOAD_PRESET);
    form.append('folder', 'pulsefit/avatars');
    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(ENV.CLOUDINARY_CLOUD_NAME)}/image/upload`,
      { method: 'POST', body: form, signal: AbortSignal.timeout(12000) }
    );
    const body = (await res.json().catch(() => null)) as any;
    if (res.ok && body?.secure_url) {
      console.log('✅ Cloudinary (unsigned preset): upload OK');
      return true;
    }
    console.error(`❌ Cloudinary (unsigned preset): HTTP ${res.status} — ${body?.error?.message || 'failed'}`);
  }

  return false;
};

const run = async () => {
  console.log('🔍 Running PulseFit external service probes...\n');
  const mongoOk = await probeMongo();
  const smtpOk = await probeSmtp();
  const cloudOk = await probeCloudinary();
  console.log(`\nSummary: MongoDB=${mongoOk ? 'OK' : 'FAIL'} | SMTP=${smtpOk ? 'OK' : 'FAIL'} | Cloudinary=${cloudOk ? 'OK' : 'ACTION_NEEDED'}`);
  if (!mongoOk || !smtpOk) {
    process.exitCode = 1;
  }
};

run().catch((err) => {
  console.error('Probe crashed:', err);
  process.exit(1);
});
