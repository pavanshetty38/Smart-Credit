import React, { useEffect, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import {
  CreditCard,
  User,
  Mail,
  Lock,
  Eye,
  EyeOff,
  KeyRound,
  Store,
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  FileCheck2
} from "lucide-react";
import api from "./api";

export default function Register() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "customer" });
  const [showPassword, setShowPassword] = useState(false);
  const [kycFile, setKycFile] = useState(null);
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [verificationToken, setVerificationToken] = useState("");
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const normalizedEmail = form.email.trim().toLowerCase();
  const isEmailVerified = Boolean(verificationToken && verifiedEmail === normalizedEmail);

  const formatRequestError = (err, fallback) => {
    if (err.response?.data?.message) return err.response.data.message;
    if (err.request && !err.response) {
      return "Unable to reach the server. Please make sure the backend is running on port 5000.";
    }
    return fallback;
  };

  const registerWithToken = async (token) => {
    let res;
    if (kycFile) {
      const fd = new FormData();
      Object.entries({ ...form, email: normalizedEmail }).forEach(([k, v]) => fd.append(k, v));
      fd.append("verificationToken", token);
      fd.append("kycDocument", kycFile);
      res = await api.post("/auth/register", fd, { headers: { "Content-Type": "multipart/form-data" } });
    } else {
      res = await api.post("/auth/register", {
        ...form,
        email: normalizedEmail,
        verificationToken: token,
      });
    }
    setMessage(res.data.message || "Registration successful. You can login now.");
    setTimeout(() => navigate("/login"), 1200);
  };

  const handleSendOtp = async () => {
    setError("");
    setMessage("");

    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError("Please enter a valid email address first.");
      return;
    }

    setSendingOtp(true);
    try {
      const { data } = await api.post("/auth/send-otp", { email: normalizedEmail });
      setOtpSent(true);
      setOtp("");
      setVerificationToken("");
      setVerifiedEmail("");
      setCooldown(data.resendAfterSeconds || 60);
      setMessage(data.message || `Verification OTP sent to ${normalizedEmail}`);
    } catch (err) {
      if (err.response?.data?.retryAfter) {
        setCooldown(err.response.data.retryAfter);
      }
      setError(formatRequestError(err, "Failed to send OTP"));
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyOtp = async () => {
    setError("");
    setMessage("");

    if (!normalizedEmail) {
      setError("Please enter your email address first.");
      return null;
    }
    if (!/^\d{6}$/.test(otp.trim())) {
      setError("Please enter the 6-digit verification code.");
      return null;
    }

    setVerifyingOtp(true);
    try {
      const { data } = await api.post("/auth/verify-otp", {
        email: normalizedEmail,
        otp: otp.trim(),
      });
      setVerificationToken(data.verificationToken);
      setVerifiedEmail(normalizedEmail);
      setMessage(data.message || "Email verified successfully.");
      return data.verificationToken;
    } catch (err) {
      setError(formatRequestError(err, "Invalid or expired OTP"));
      return null;
    } finally {
      setVerifyingOtp(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setMessage("");

    setBusy(true);
    try {
      let token = isEmailVerified ? verificationToken : null;

      if (!token) {
        if (!/^\d{6}$/.test(otp.trim())) {
          setError(
            otpSent
              ? "Please enter the 6-digit verification code sent to your email."
              : "Please click 'Send OTP' and enter the 6-digit verification code."
          );
          return;
        }
        const { data } = await api.post("/auth/verify-otp", {
          email: normalizedEmail,
          otp: otp.trim(),
        });
        token = data.verificationToken;
        setVerificationToken(token);
        setVerifiedEmail(normalizedEmail);
      }

      await registerWithToken(token);
    } catch (err) {
      const msg = formatRequestError(err, "Registration failed");
      if (msg.toLowerCase().includes("verification expired")) {
        setVerificationToken("");
        setVerifiedEmail("");
      }
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <form className="auth-card auth-card--wide" onSubmit={submit}>
        <Link to="/" className="auth-brand-link">
          <div className="logo-box" style={{ width: "32px", height: "32px", borderRadius: "9px" }}>
            <CreditCard size={17} color="#ffffff" />
          </div>
          <span>SmartCredit</span>
        </Link>

        <div className="auth-heading">
          <h1>Create account</h1>
          <p className="auth-subtitle">Join as a customer or merchant in under a minute</p>
        </div>

        {error && (
          <div className="alert error">
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}
        {message && (
          <div className="alert success">
            <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
            <span>{message}</span>
          </div>
        )}

        <label>Account type</label>
        <div className="auth-role-grid" role="radiogroup" aria-label="Account type">
          <button
            type="button"
            className={`auth-role-option${form.role === "customer" ? " active" : ""}`}
            onClick={() => setForm({ ...form, role: "customer" })}
          >
            <User size={16} /> Customer
          </button>
          <button
            type="button"
            className={`auth-role-option${form.role === "merchant" ? " active" : ""}`}
            onClick={() => setForm({ ...form, role: "merchant" })}
          >
            <Store size={16} /> Merchant
          </button>
        </div>

        <label>Full Name</label>
        <div className="auth-input-wrap">
          <span className="auth-input-icon"><User size={16} /></span>
          <input
            required
            placeholder="Enter your full name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>

        <label>Email</label>
        <div className="auth-inline-row">
          <div className="auth-input-wrap">
            <span className="auth-input-icon"><Mail size={16} /></span>
            <input
              type="email"
              required
              placeholder="you@example.com"
              value={form.email}
              onChange={(e) => {
                setForm({ ...form, email: e.target.value });
                setVerificationToken("");
                setVerifiedEmail("");
                setOtpSent(false);
                setOtp("");
                setCooldown(0);
              }}
            />
          </div>
          <button
            type="button"
            className={`auth-inline-btn${isEmailVerified ? " is-verified" : ""}`}
            disabled={sendingOtp || cooldown > 0 || isEmailVerified}
            onClick={handleSendOtp}
          >
            {isEmailVerified ? (
              <>
                <CheckCircle2 size={14} /> Verified
              </>
            ) : sendingOtp ? (
              "Sending..."
            ) : cooldown > 0 ? (
              `Resend (${cooldown}s)`
            ) : otpSent ? (
              "Resend OTP"
            ) : (
              "Send OTP"
            )}
          </button>
        </div>

        <div className={`auth-otp-box${isEmailVerified ? " is-verified" : otpSent ? " is-active" : ""}`}>
          <label>Email Verification Code (OTP)</label>
          <div className="auth-inline-row">
            <div className="auth-input-wrap">
              <span className="auth-input-icon"><KeyRound size={16} /></span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                disabled={isEmailVerified}
                className="auth-otp-input"
                placeholder="000000"
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              />
            </div>
            <button
              type="button"
              className={`auth-inline-btn${isEmailVerified ? " is-verified" : ""}`}
              disabled={verifyingOtp || isEmailVerified || otp.length !== 6}
              onClick={handleVerifyOtp}
            >
              {isEmailVerified ? (
                <>
                  <CheckCircle2 size={14} /> Verified
                </>
              ) : verifyingOtp ? (
                "Checking..."
              ) : (
                "Verify"
              )}
            </button>
          </div>
          <p className={`auth-otp-status${isEmailVerified ? " verified" : ""}`}>
            {isEmailVerified ? (
              <>
                <CheckCircle2 size={13} /> Email verified ({normalizedEmail})
              </>
            ) : otpSent ? (
              `Code sent to ${normalizedEmail}. Check your inbox or spam folder.`
            ) : (
              "Click 'Send OTP' above to receive a 6-digit verification code."
            )}
          </p>
        </div>

        <label>Password</label>
        <div className="auth-input-wrap has-toggle">
          <span className="auth-input-icon"><Lock size={16} /></span>
          <input
            type={showPassword ? "text" : "password"}
            minLength="6"
            required
            placeholder="At least 6 characters"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <button
            type="button"
            className="auth-eye-btn"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Hide password" : "Show password"}
          >
            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>

        <label>KYC Document (optional)</label>
        <label className={`auth-file-drop${kycFile ? " has-file" : ""}`}>
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png"
            onChange={(e) => setKycFile(e.target.files?.[0] || null)}
          />
          <span className="auth-file-icon">
            {kycFile ? <FileCheck2 size={18} /> : <UploadCloud size={18} />}
          </span>
          <span className="auth-file-meta">
            <strong>{kycFile ? kycFile.name : "Upload PDF, JPG, or PNG"}</strong>
            <small>
              {kycFile
                ? `${(kycFile.size / 1024).toFixed(1)} KB • Click to replace`
                : "Max 5 MB • You can also upload later"}
            </small>
          </span>
        </label>

        <button className="primary" disabled={busy || sendingOtp || verifyingOtp}>
          {busy ? "Creating Account..." : `Create ${form.role === "merchant" ? "Merchant" : "Customer"} Account`}
        </button>

        <div className="auth-divider" />
        <p className="auth-link">
          Already registered? <Link to="/login">Sign in</Link>
        </p>

        <div className="auth-security-note">
          <ShieldCheck size={13} />
          <span>Simulated academic credit platform</span>
        </div>
      </form>
    </div>
  );
}
