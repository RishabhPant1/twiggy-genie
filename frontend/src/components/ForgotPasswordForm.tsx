import { useEffect, useRef, useState } from "react";
import { api } from "../api";

interface Props {
  initialEmail?: string;
  autoSendOnMount?: boolean;
  onBack: () => void;
  onSuccess: (message: string, email: string) => void;
}

/**
 * 3-step Forgot Password flow:
 * 1) Send 6-digit OTP immediately (when email is already entered on Sign in) or ask for email.
 * 2) Verify OTP -> receive short-lived reset_token (does NOT log the user in).
 * 3) Enter New Password + Confirm Password -> update password & return to Sign in page.
 */
export function ForgotPasswordForm({
  initialEmail = "",
  autoSendOnMount = false,
  onBack,
  onSuccess,
}: Props) {
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [step, setStep] = useState<"email" | "otp" | "new_password">("email");
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const autoSentRef = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const sendCode = async (targetEmail?: string) => {
    const normalized = (targetEmail ?? email).trim().toLowerCase();
    if (!normalized) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.forgotPassword(normalized);
      setEmail(normalized);
      setInfoMsg(res.message);
      setStep("otp");
      setCooldown(60);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send reset code.");
      setStep("email");
    } finally {
      setBusy(false);
    }
  };

  // Auto-send OTP right away when the user already typed their email and clicked "Forgot password?".
  useEffect(() => {
    if (autoSendOnMount && initialEmail.trim() && !autoSentRef.current) {
      autoSentRef.current = true;
      void sendCode(initialEmail);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api.verifyResetOtp(email.trim().toLowerCase(), code.trim());
      setResetToken(res.reset_token);
      setStep("new_password");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid reset code.");
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError("New password and confirm password do not match.");
      return;
    }
    if (!resetToken) {
      setError("Please verify your OTP first.");
      setStep("otp");
      return;
    }
    setBusy(true);
    try {
      const normalized = email.trim().toLowerCase();
      const res = await api.resetPassword(normalized, resetToken, newPassword, confirmPassword);
      onSuccess(res.message, normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password reset failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3.5">
      <div>
        <h2 className="text-base font-bold text-stone-900">
          {step === "new_password" ? "Set new password" : "Reset your password"}
        </h2>
        <p className="text-xs text-stone-500 mt-0.5">
          {step === "email" && "Enter your account email to receive a 6-digit reset OTP."}
          {step === "otp" && "Enter the 6-digit OTP sent to your email."}
          {step === "new_password" && "OTP verified! Choose a new password, then sign in."}
        </p>
      </div>

      {step === "email" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendCode();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="text-xs font-medium text-stone-600">Account email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@gmail.com"
              className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          {error && (
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm transition disabled:opacity-60"
          >
            {busy ? "Sending OTP..." : "Send reset OTP"}
          </button>
        </form>
      )}

      {step === "otp" && (
        <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-3.5">
          {infoMsg && (
            <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-3 py-2">
              {infoMsg}
            </div>
          )}
          <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2">
            Don&apos;t see it in your Primary Inbox? Please check your <strong>Spam / Promotions</strong>{" "}
            folder and mark it <strong>Not spam</strong>.
          </div>
          <div>
            <label className="text-xs font-medium text-stone-600">6-digit OTP</label>
            <input
              required
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              placeholder="123456"
              className="mt-1 w-full px-3 py-2 text-sm tracking-widest font-mono border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          {error && (
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={busy || code.trim().length < 6}
            className="w-full py-2.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm transition disabled:opacity-60"
          >
            {busy ? "Verifying OTP..." : "Verify OTP"}
          </button>
          <div className="flex items-center justify-between text-xs text-stone-500">
            <button
              type="button"
              onClick={() => {
                setStep("email");
                setCode("");
                setError(null);
              }}
              className="hover:text-stone-800"
            >
              Change email
            </button>
            <button
              type="button"
              disabled={busy || cooldown > 0}
              onClick={() => void sendCode()}
              className="hover:text-brand-600 disabled:opacity-50"
            >
              {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend OTP"}
            </button>
          </div>
        </form>
      )}

      {step === "new_password" && (
        <form onSubmit={(e) => void handleReset(e)} className="space-y-3.5">
          <div>
            <label className="text-xs font-medium text-stone-600">New Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min 6 characters"
              className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-stone-600">Confirm Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          {error && (
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm transition disabled:opacity-60"
          >
            {busy ? "Updating password..." : "Update password"}
          </button>
        </form>
      )}

      <button
        type="button"
        onClick={onBack}
        className="w-full py-1.5 text-xs text-stone-500 hover:text-stone-800"
      >
        ← Back to sign in
      </button>
    </div>
  );
}
