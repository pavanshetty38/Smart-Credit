import mongoose from 'mongoose';

const emailOtpSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  purpose: {
    type: String,
    enum: ['register', 'reset_password', 'purchase_otp'],
    default: 'register'
  },
  otpHash: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  lastSentAt: { type: Date, default: Date.now },
  verified: { type: Boolean, default: false },
  verificationTokenHash: { type: String, default: '' },
  expiresAt: { type: Date, required: true }
});

emailOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('EmailOtp', emailOtpSchema);

