import React, { useEffect, useState } from "react";
import { useNavigate, Link, useSearchParams } from "react-router-dom";
import {
  CreditCard,
  Mail,
  Lock,
  Eye,
  EyeOff,
  KeyRound,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  ArrowLeft
} from "lucide-react";
import api from "./api";

export default function Login() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [mode, setMode] = useState("login"); // "login" | "forgot"
  const [form, setForm] = useState({ email: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);

  // Forgot password state
  const [resetEmail, setResetEmail] = useState("");
  const [resetOtp, setResetOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [resetOtpSent, setResetOtpSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (searchParams.get("expired") === "1") {
      setError("Your session has expired. Please sign in again.");
    }
  }, [searchParams]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { data } = await api.post("/auth/login", form);
      const token = data.token || data.accessToken;
      const user = data.user || data.account;
      if (token) localStorage.setItem("token", token);
      if (user) localStorage.setItem("user", JSON.stringify(user));

      const role = user?.role;
      navigate(role === "admin" ? "/admin" : role === "merchant" ? "/merchant" : "/customer");
    } catch (err) {
      setError(err.response?.data?.message || "Login failed");
    } finally {
      setBusy(false);
    }
  };

  const sendResetOtp = async () => {
    const email = resetEmail.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Please enter a valid email address.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { data } = await api.post("/auth/forgot-password/send-otp", { email });
      setResetOtpSent(true);
      setCooldown(data.resendAfterSeconds || 60);
      setMessage(data.message || `Password reset OTP sent to ${email}`);
    } catch (err) {
      if (err.response?.data?.retryAfter) setCooldown(err.response.data.retryAfter);
      setError(err.response?.data?.message || "Failed to send reset OTP");
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const email = resetEmail.trim().toLowerCase();
      const { data } = await api.post("/auth/forgot-password/reset", {
        email,
        otp: resetOtp.trim(),
        newPassword,
      });
      setMessage(data.message || "Password reset successful. Please sign in.");
      setForm({ email, password: "" });
      setResetOtp("");
      setNewPassword("");
      setResetOtpSent(false);
      setTimeout(() => setMode("login"), 1200);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to reset password");
    } finally {
      setBusy(false);
    }
  };

  const brandHeader = (
    <Link to="/" className="auth-brand-link">
      <div className="logo-box" style={{ width: "32px", height: "32px", borderRadius: "9px" }}>
        <CreditCard size={17} color="#ffffff" />
      </div>
      <span>SmartCredit</span>
    </Link>
  );

  if (mode === "forgot") {
    return (
      <div className="auth-page">
        <form className="auth-card" onSubmit={submitReset}>
          {brandHeader}
          <div className="auth-heading">
            <h1>Reset password</h1>
            <p className="auth-subtitle">We'll send a 6-digit verification code to your email</p>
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

          <label>Account Email</label>
          <div className="auth-inline-row">
            <div className="auth-input-wrap">
              <span className="auth-input-icon"><Mail size={16} /></span>
              <input
                type="email"
                required
                placeholder="you@example.com"
                value={resetEmail}
                onChange={(e) => {
                  setResetEmail(e.target.value);
                  setResetOtpSent(false);
                }}
              />
            </div>
            <button
              type="button"
              className="auth-inline-btn"
              disabled={busy || cooldown > 0}
              onClick={sendResetOtp}
            >
              {cooldown > 0 ? `Resend (${cooldown}s)` : resetOtpSent ? "Resend OTP" : "Send OTP"}
            </button>
          </div>

          <div className={`auth-otp-box${resetOtpSent ? " is-active" : ""}`}>
            <label>Reset OTP (6 digits)</label>
            <div className="auth-input-wrap">
              <span className="auth-input-icon"><KeyRound size={16} /></span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                className="auth-otp-input"
                placeholder="000000"
                value={resetOtp}
                onChange={(e) => setResetOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              />
            </div>
          </div>

          <label>New Password</label>
          <div className="auth-input-wrap has-toggle">
            <span className="auth-input-icon"><Lock size={16} /></span>
            <input
              type={showNewPassword ? "text" : "password"}
              minLength="6"
              required
              placeholder="At least 6 characters"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <button
              type="button"
              className="auth-eye-btn"
              onClick={() => setShowNewPassword((v) => !v)}
              aria-label={showNewPassword ? "Hide password" : "Show password"}
            >
              {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>

          <button className="primary" disabled={busy || resetOtp.length !== 6}>
            {busy ? "Resetting..." : "Reset Password"}
          </button>

          <div className="auth-divider" />
          <p className="auth-link">
            <button
              type="button"
              className="auth-text-btn"
              style={{ display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "13.5px" }}
              onClick={() => {
                setMode("login");
                setError("");
                setMessage("");
              }}
            >
              <ArrowLeft size={14} /> Back to Login
            </button>
          </p>
        </form>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        {brandHeader}
        <div className="auth-heading">
          <h1>Welcome back</h1>
          <p className="auth-subtitle">Sign in to manage your Smart Credit account</p>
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

        <label>Email</label>
        <div className="auth-input-wrap">
          <span className="auth-input-icon"><Mail size={16} /></span>
          <input
            type="email"
            placeholder="you@example.com"
            value={form.email}
            required
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </div>

        <div className="auth-label-row">
          <label>Password</label>
          <button
            type="button"
            className="auth-text-btn"
            onClick={() => {
              setResetEmail(form.email);
              setMode("forgot");
              setError("");
              setMessage("");
            }}
          >
            Forgot password?
          </button>
        </div>
        <div className="auth-input-wrap has-toggle">
          <span className="auth-input-icon"><Lock size={16} /></span>
          <input
            type={showPassword ? "text" : "password"}
            placeholder="Enter your password"
            value={form.password}
            required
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

        <button className="primary" disabled={busy}>
          {busy ? "Signing in..." : "Sign In"}
        </button>

        <div className="auth-divider" />
        <p className="auth-link">
          Don't have an account? <Link to="/register">Create account</Link>
        </p>

        <div className="auth-security-note">
          <ShieldCheck size={13} />
          <span>Protected with JWT & Email OTP verification</span>
        </div>
      </form>
    </div>
  );
}
