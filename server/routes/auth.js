import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import EmailOtp from '../models/EmailOtp.js';
import { auth } from '../middleware/auth.js';
import { kycUpload, processUploadedFile } from '../middleware/upload.js';
import { sendOtpEmail } from '../mailer.js';
import { notifyUser } from '../utils.js';

const router = Router();
const tokenFor = u => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '7d' });

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_TTL_MS = 10 * 60 * 1000;
const VERIFIED_TTL_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

const normalizeEmail = (email) => String(email || '').trim().toLowerCase();
const hashValue = (value) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET).update(String(value)).digest('hex');

function safeEqualHex(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

async function issueEmailOtp(email, purpose = 'register', mailOptions = {}) {
  const existing = await EmailOtp.findOne({ email });
  if (existing && existing.purpose === purpose && existing.lastSentAt) {
    const elapsed = Date.now() - existing.lastSentAt.getTime();
    if (elapsed < RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
      const err = new Error(`Please wait ${waitSec}s before requesting a new OTP`);
      err.status = 429;
      err.retryAfter = waitSec;
      throw err;
    }
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  await EmailOtp.findOneAndUpdate(
    { email },
    {
      email,
      purpose,
      otpHash: hashValue(otp),
      attempts: 0,
      lastSentAt: now,
      verified: false,
      verificationTokenHash: '',
      expiresAt
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  try {
    await sendOtpEmail(email, otp, { purpose, ...mailOptions });
  } catch (mailErr) {
    await EmailOtp.deleteOne({ email });
    console.error('OTP email send error:', mailErr);
    const err = new Error(
      mailErr.message || 'Failed to send verification email. Please check SMTP settings.'
    );
    err.status = mailErr.status || 500;
    throw err;
  }
}

router.post('/send-otp', async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (!email || !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ message: 'Please enter a valid email address' });
    }

    if (await User.findOne({ email })) {
      return res.status(409).json({ message: 'Email already registered' });
    }

    await issueEmailOtp(email, 'register');

    res.json({
      message: `Verification OTP sent to ${email}`,
      expiresInMinutes: 10,
      resendAfterSeconds: 60
    });
  } catch (e) {
    res.status(e.status || 500).json({
      message: e.message,
      ...(e.retryAfter ? { retryAfter: e.retryAfter } : {})
    });
  }
});

router.post('/verify-otp', async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const otp = String(req.body.otp || '').trim();

    if (!email || !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ message: 'Please enter a valid email address' });
    }
    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({ message: 'Please enter a valid 6-digit OTP' });
    }

    const record = await EmailOtp.findOne({ email, purpose: 'register' });
    if (!record || record.expiresAt.getTime() < Date.now()) {
      if (record) await EmailOtp.deleteOne({ email });
      return res.status(400).json({ message: 'OTP expired or not found. Please request a new OTP.' });
    }

    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      return res.status(429).json({ message: 'Too many invalid attempts. Please request a new OTP.' });
    }

    if (!safeEqualHex(record.otpHash, hashValue(otp))) {
      record.attempts += 1;
      await record.save();
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - record.attempts);
      return res.status(400).json({
        message: remaining > 0
          ? `Invalid OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Too many invalid attempts. Please request a new OTP.'
      });
    }

    const verificationToken = crypto.randomBytes(32).toString('hex');
    record.verified = true;
    record.verificationTokenHash = hashValue(verificationToken);
    record.expiresAt = new Date(Date.now() + VERIFIED_TTL_MS);
    await record.save();

    res.json({
      verified: true,
      verificationToken,
      message: 'Email verified successfully.'
    });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// --------------------------------------------------
// FORGOT / RESET PASSWORD VIA EMAIL OTP
// --------------------------------------------------
router.post('/forgot-password/send-otp', async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    if (!email || !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ message: 'Please enter a valid email address' });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({ message: 'No account found with this email address' });
    }

    await issueEmailOtp(email, 'reset_password');

    res.json({
      message: `Password reset OTP sent to ${email}`,
      expiresInMinutes: 10,
      resendAfterSeconds: 60
    });
  } catch (e) {
    res.status(e.status || 500).json({
      message: e.message,
      ...(e.retryAfter ? { retryAfter: e.retryAfter } : {})
    });
  }
});

router.post('/forgot-password/reset', async (req, res) => {
  try {
    const email = normalizeEmail(req.body.email);
    const otp = String(req.body.otp || '').trim();
    const newPassword = String(req.body.newPassword || '');

    if (!email || !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ message: 'Please enter a valid email address' });
    }
    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({ message: 'Please enter a valid 6-digit OTP' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ message: 'New password must be at least 6 characters' });
    }

    const record = await EmailOtp.findOne({ email, purpose: 'reset_password' });
    if (!record || record.expiresAt.getTime() < Date.now()) {
      if (record) await EmailOtp.deleteOne({ email });
      return res.status(400).json({ message: 'OTP expired or not found. Please request a new OTP.' });
    }

    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      return res.status(429).json({ message: 'Too many invalid attempts. Please request a new OTP.' });
    }

    if (!safeEqualHex(record.otpHash, hashValue(otp))) {
      record.attempts += 1;
      await record.save();
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - record.attempts);
      return res.status(400).json({
        message: remaining > 0
          ? `Invalid OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Too many invalid attempts. Please request a new OTP.'
      });
    }

    const user = await User.findOne({ email });
    if (!user) {
      await EmailOtp.deleteOne({ email });
      return res.status(404).json({ message: 'Account not found' });
    }

    user.password = await bcrypt.hash(newPassword, 12);
    await user.save();
    await EmailOtp.deleteOne({ email });

    await notifyUser(
      user,
      'Password changed successfully',
      'Your Smart Credit account password was reset using email OTP verification. If you did not make this change, contact support immediately.',
      'account',
      { event: 'password_reset' }
    );

    res.json({ message: 'Password reset successful. You can now sign in with your new password.' });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.post('/register', (req, res, next) => {
  kycUpload.single('kycDocument')(req, res, (err) => {
    if (err) return res.status(400).json({ message: err.message });
    next();
  });
}, async (req, res) => {
  try {
    const { name, email, password, role = 'customer', phone = '', address = '', verificationToken = '' } = req.body;
    const normalizedEmail = normalizeEmail(email);

    if (!name || !normalizedEmail || !password) {
      return res.status(400).json({ message: 'Name, email and password are required' });
    }
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      return res.status(400).json({ message: 'Please enter a valid email address' });
    }
    if (!['customer', 'merchant'].includes(role)) {
      return res.status(400).json({ message: 'Invalid role' });
    }
    if (await User.findOne({ email: normalizedEmail })) {
      return res.status(409).json({ message: 'Email already registered' });
    }

    if (!verificationToken) {
      return res.status(400).json({ message: 'Email verification is required. Please verify your email with OTP.' });
    }

    const otpRecord = await EmailOtp.findOne({ email: normalizedEmail, purpose: 'register', verified: true });
    if (
      !otpRecord ||
      otpRecord.expiresAt.getTime() < Date.now() ||
      !safeEqualHex(otpRecord.verificationTokenHash, hashValue(verificationToken))
    ) {
      return res.status(400).json({ message: 'Email verification expired or invalid. Please verify your email again.' });
    }

    const doc = req.file ? processUploadedFile(req.file, 'other') : null;
    const kycDocuments = doc ? [doc] : [];
    const user = await User.create({
      name,
      email: normalizedEmail,
      emailVerified: true,
      password: await bcrypt.hash(password, 12),
      role,
      phone,
      address,
      kycDocuments
    });

    await EmailOtp.deleteOne({ email: normalizedEmail });

    res.status(201).json({
      message: 'Registration successful. You can login now.',
      token: tokenFor(user),
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        role: user.role,
        kycStatus: user.kycStatus,
        kycDocuments: user.kycDocuments
      }
    });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

router.post('/login', async (req, res) => {
  const user = await User.findOne({ email: normalizeEmail(req.body.email) });
  if (!user || !(await bcrypt.compare(req.body.password || '', user.password))) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }
  res.json({
    token: tokenFor(user),
    user: {
      id: user._id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      role: user.role,
      kycStatus: user.kycStatus
    }
  });
});

router.get('/me', auth, async (req, res) => res.json({ user: req.user }));

export default router;
