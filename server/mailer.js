import dns from 'node:dns';
import nodemailer from 'nodemailer';

// Prefer IPv4 on networks where IPv6/DNS resolution can be flaky
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore on older runtimes
}

const TRANSIENT_ERROR_CODES = new Set(['EDNS', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET']);

async function sendWithRetry(transporter, mailOptions, retries = 1) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await transporter.sendMail(mailOptions);
    } catch (err) {
      lastErr = err;
      const isTransient = TRANSIENT_ERROR_CODES.has(err?.code);
      if (!isTransient || attempt === retries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  throw lastErr;
}

function isPlaceholder(value) {
  if (!value) return true;
  const v = value.trim().toLowerCase();
  return (
    v.includes('your-email@gmail.com') ||
    v.includes('your-app-password') ||
    v.includes('your-brevo-api-key') ||
    v.includes('your-resend-api-key') ||
    (v.includes('<') && v.includes('>'))
  );
}

function stripOuterQuotes(value) {
  return String(value ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

function parseFrom(rawFrom, fallbackEmail) {
  const cleaned = stripOuterQuotes(rawFrom);
  const match = cleaned.match(/^(.*?)<\s*([^<>]+)\s*>$/);
  if (match) {
    return {
      name: stripOuterQuotes(match[1]) || 'Smart Credit',
      email: match[2].trim(),
      formatted: `${stripOuterQuotes(match[1]) || 'Smart Credit'} <${match[2].trim()}>`
    };
  }
  const email = cleaned || fallbackEmail || '';
  return {
    name: 'Smart Credit',
    email,
    formatted: email ? `Smart Credit <${email}>` : 'Smart Credit'
  };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendViaBrevo({ to, subject, text, html }) {
  const apiKey = stripOuterQuotes(process.env.BREVO_API_KEY);
  const fallbackEmail = stripOuterQuotes(process.env.SMTP_USER);
  const sender = parseFrom(process.env.BREVO_FROM || process.env.SMTP_FROM, fallbackEmail);

  if (!sender.email) {
    const err = new Error('Please set SMTP_FROM or BREVO_FROM to your verified Brevo sender email.');
    err.status = 500;
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'content-type': 'application/json',
        accept: 'application/json'
      },
      body: JSON.stringify({
        sender: { name: sender.name, email: sender.email },
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: html
      }),
      signal: controller.signal
    });

    if (!res.ok) {
      const detail = await res.text();
      const err = new Error(`Brevo email error (${res.status}): ${detail}`);
      err.status = 502;
      throw err;
    }
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaResend({ to, subject, text, html }) {
  const apiKey = stripOuterQuotes(process.env.RESEND_API_KEY);
  const fallbackEmail = stripOuterQuotes(process.env.SMTP_USER) || 'onboarding@resend.dev';
  const sender = parseFrom(process.env.RESEND_FROM || process.env.SMTP_FROM, fallbackEmail);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        from: sender.formatted,
        to: [to],
        subject,
        text,
        html
      }),
      signal: controller.signal
    });

    if (!res.ok) {
      const detail = await res.text();
      const err = new Error(`Resend email error (${res.status}): ${detail}`);
      err.status = 502;
      throw err;
    }
  } finally {
    clearTimeout(timer);
  }
}

function createTransporter() {
  const host = stripOuterQuotes(process.env.SMTP_HOST || 'smtp.gmail.com');
  const port = Number(stripOuterQuotes(process.env.SMTP_PORT || '587'));
  const user = stripOuterQuotes(process.env.SMTP_USER);
  let pass = stripOuterQuotes(process.env.SMTP_PASS);

  if (isPlaceholder(user) || isPlaceholder(pass)) {
    const err = new Error(
      'Email service is not configured yet. Set BREVO_API_KEY (recommended on Render), RESEND_API_KEY, or SMTP_USER & SMTP_PASS in server/.env.'
    );
    err.status = 500;
    throw err;
  }

  // Gmail App Passwords are often copied with spaces (e.g. "abcd efgh ijkl mnop")
  if (host.toLowerCase().includes('gmail.com')) {
    pass = pass.replace(/\s+/g, '');
  }

  const from = parseFrom(process.env.SMTP_FROM, user).formatted;
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });

  return { transporter, from };
}

async function deliverEmail({ to, subject, text, html }) {
  const brevoKey = stripOuterQuotes(process.env.BREVO_API_KEY);
  if (brevoKey && !isPlaceholder(brevoKey)) {
    return sendViaBrevo({ to, subject, text, html });
  }

  const resendKey = stripOuterQuotes(process.env.RESEND_API_KEY);
  if (resendKey && !isPlaceholder(resendKey)) {
    return sendViaResend({ to, subject, text, html });
  }

  const { transporter, from } = createTransporter();
  try {
    return await sendWithRetry(transporter, { from, to, subject, text, html });
  } catch (err) {
    if (err?.code === 'ETIMEDOUT' || err?.code === 'ESOCKET' || /timeout/i.test(err?.message || '')) {
      const wrapped = new Error(
        'SMTP connection timed out. Render free tier blocks outbound SMTP ports (465/587). Add BREVO_API_KEY (or RESEND_API_KEY) in Environment Variables to send via HTTPS instead.'
      );
      wrapped.status = 504;
      throw wrapped;
    }
    throw err;
  }
}

const TYPE_STYLES = {
  purchase: { label: 'Purchase', bg: '#eff6ff', color: '#1d4ed8' },
  repayment: { label: 'Repayment', bg: '#ecfdf5', color: '#047857' },
  settlement: { label: 'Settlement', bg: '#f0f9ff', color: '#0369a1' },
  kyc: { label: 'KYC Update', bg: '#fef3c7', color: '#b45309' },
  dispute: { label: 'Dispute', bg: '#fef2f2', color: '#b91c1c' },
  reminder: { label: 'Due Reminder', bg: '#fff7ed', color: '#c2410c' },
  account: { label: 'Account', bg: '#f5f3ff', color: '#6d28d9' },
  system: { label: 'Notification', bg: '#f1f5f9', color: '#334155' }
};

export async function sendOtpEmail(to, otp, options = {}) {
  const purpose = options.purpose || 'register';
  const amount = options.amount ? Number(options.amount) : null;
  const merchantName = options.merchantName || '';

  let subject = 'Smart Credit - Your Email Verification OTP';
  let intro = 'Use the verification code below to confirm your email address and complete registration.';

  if (purpose === 'reset_password') {
    subject = 'Smart Credit - Password Reset OTP';
    intro = 'Use the verification code below to reset your Smart Credit password.';
  } else if (purpose === 'purchase_otp') {
    subject = `Smart Credit - High-Value Purchase OTP${amount ? ` (₹${amount.toLocaleString('en-IN')})` : ''}`;
    intro = amount
      ? `Enter the verification code below to authorize your credit purchase of ₹${amount.toLocaleString('en-IN')}${merchantName ? ` at ${escapeHtml(merchantName)}` : ''}.`
      : 'Enter the verification code below to authorize your high-value credit purchase.';
  }

  await deliverEmail({
    to,
    subject,
    text: `${intro.replace(/<[^>]+>/g, '')}\n\nOTP: ${otp}\n\nThis code expires in 10 minutes. If you did not request this, you can ignore this email.`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background: #ffffff;">
        <h2 style="margin: 0 0 8px; color: #0f172a; font-size: 20px;">Smart Credit</h2>
        <p style="margin: 0 0 20px; color: #475569; font-size: 14px;">${intro}</p>
        <div style="background: #f1f5f9; border: 1px dashed #cbd5e1; border-radius: 10px; padding: 18px; text-align: center; margin: 20px 0;">
          <span style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #1e40af;">${escapeHtml(otp)}</span>
        </div>
        <p style="margin: 0 0 8px; color: #475569; font-size: 13px;">This code will expire in <strong>10 minutes</strong>.</p>
        <p style="margin: 0; color: #94a3b8; font-size: 12px;">If you did not request this code, please ignore this email or secure your account.</p>
      </div>
    `
  });
}

export async function sendNotificationEmail({ to, name, role, title, message, type = 'system' }) {
  const badge = TYPE_STYLES[type] || TYPE_STYLES.system;
  const greeting = name ? `Hi ${escapeHtml(name)},` : 'Hello,';
  const roleLabel = role === 'merchant' ? 'Merchant Account' : 'Customer Account';
  const timestamp = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

  await deliverEmail({
    to,
    subject: `Smart Credit - ${title}`,
    text: `${name ? `Hi ${name},\n\n` : ''}${title}\n${message}\n\nAccount: ${roleLabel}\nTime: ${timestamp} IST\n\n— Smart Credit`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background: #ffffff;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 18px;">
          <h2 style="margin: 0; color: #0f172a; font-size: 20px;">Smart Credit</h2>
        </div>
        <span style="display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: ${badge.bg}; color: ${badge.color}; margin-bottom: 14px;">
          ${escapeHtml(badge.label)}
        </span>
        <p style="margin: 0 0 8px; color: #475569; font-size: 14px;">${greeting}</p>
        <h3 style="margin: 0 0 10px; color: #0f172a; font-size: 18px;">${escapeHtml(title)}</h3>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; margin: 14px 0 20px; color: #334155; font-size: 14px; line-height: 1.5;">
          ${escapeHtml(message)}
        </div>
        <p style="margin: 0; color: #94a3b8; font-size: 12px;">
          ${escapeHtml(roleLabel)} &bull; ${escapeHtml(timestamp)} IST
        </p>
        <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 18px 0 12px;" />
        <p style="margin: 0; color: #94a3b8; font-size: 11px;">
          This is an automated notification from Smart Credit. Please do not reply to this email.
        </p>
      </div>
    `
  });
}
