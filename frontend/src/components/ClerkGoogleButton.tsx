import { useEffect, useState } from "react";
import { useAuth, useClerk, useSignIn, useSignUp } from "@clerk/react";
import { api, setStoredToken } from "../api";
import { ALL_ALLERGENS, ALL_CITIES, type DietType, type UserProfile } from "../types";

const LOGOUT_FLAG = "twiggy_clerk_logged_out";
const OTP_IN_PROGRESS_FLAG = "twiggy_otp_in_progress";
const BLOCKED_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "fake.com",
  "mailinator.com",
  "tempmail.com",
  "guerrillamail.com",
  "10minutemail.com",
  "yopmail.com",
]);

interface GoogleProps {
  onAuthenticated: (user: UserProfile) => void;
  onError: (message: string) => void;
}

function formatClerkError(err: unknown, fallback: string): string {
  const e = err as {
    longMessage?: string;
    message?: string;
    errors?: { longMessage?: string; message?: string }[];
  };
  return (
    e?.longMessage ||
    e?.errors?.[0]?.longMessage ||
    e?.errors?.[0]?.message ||
    e?.message ||
    fallback
  );
}

/**
 * Clerk Core 3 (@clerk/react) Google OAuth button.
 * Exchanges the verified Clerk session JWT for an isolated Twiggy Bearer token.
 */
export function ClerkGoogleButton({ onAuthenticated, onError }: GoogleProps) {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { signIn } = useSignIn();
  const { signOut } = useClerk();
  const [exchanging, setExchanging] = useState(false);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || exchanging) return;
    if (sessionStorage.getItem(OTP_IN_PROGRESS_FLAG) === "1") return;
    if (sessionStorage.getItem(LOGOUT_FLAG) === "1") {
      sessionStorage.removeItem(LOGOUT_FLAG);
      void signOut().catch(() => {});
      return;
    }
    let cancelled = false;
    const exchange = async () => {
      setExchanging(true);
      try {
        const jwt = await getToken();
        if (!jwt) throw new Error("Could not retrieve Clerk session token.");
        const res = await api.clerkExchange(jwt);
        if (cancelled) return;
        setStoredToken(res.token);
        onAuthenticated(res.user);
      } catch (err) {
        if (!cancelled) {
          onError(formatClerkError(err, "Google sign-in failed."));
          await signOut().catch(() => {});
        }
      } finally {
        if (!cancelled) setExchanging(false);
      }
    };
    void exchange();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, isSignedIn]);

  const handleGoogleClick = async () => {
    if (!signIn) return;
    sessionStorage.removeItem(LOGOUT_FLAG);
    onError("");
    const origin = window.location.origin;
    const { error } = await signIn.sso({
      strategy: "oauth_google",
      redirectUrl: `${origin}/`,
      redirectCallbackUrl: `${origin}/sso-callback`,
    });
    if (error) {
      onError(formatClerkError(error, "Could not start Google sign-in."));
    }
  };

  return (
    <div className="mb-5">
      <button
        type="button"
        disabled={!isLoaded || !signIn || exchanging}
        onClick={() => void handleGoogleClick()}
        className="w-full py-2.5 px-4 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 font-semibold text-sm flex items-center justify-center gap-2.5 transition disabled:opacity-60"
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
          />
          <path
            fill="#34A853"
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
          />
          <path
            fill="#FBBC05"
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
          />
          <path
            fill="#EA4335"
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
          />
        </svg>
        {exchanging ? "Signing in with Google..." : "Continue with Google"}
      </button>

      <div className="relative my-4">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-stone-200" />
        </div>
        <div className="relative flex justify-center text-[11px] uppercase tracking-wide">
          <span className="bg-white px-2 text-stone-400">or with verified email</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Clerk Core 3 (@clerk/react) verified Sign-Up flow with 6-digit Email OTP.
 * Fake or unowned email domains never receive the code and cannot register.
 */
export function ClerkEmailSignupForm({ onAuthenticated, onError }: GoogleProps) {
  const { signUp } = useSignUp();
  const { getToken } = useAuth();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("42 Indiranagar 100 Feet Road, Bengaluru");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState(500);

  const [pendingOtp, setPendingOtp] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const startSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signUp) return;
    onError("");
    const normalizedEmail = email.trim().toLowerCase();
    const domain = normalizedEmail.split("@")[1] || "";
    if (!domain || BLOCKED_DOMAINS.has(domain)) {
      onError(`Email domain '${domain || normalizedEmail}' is not allowed. Please use a real email address.`);
      return;
    }
    setBusy(true);
    try {
      // Server-side format + blocklist + real DNS MX check before requesting Clerk OTP.
      await api.validateEmail(normalizedEmail);

      sessionStorage.removeItem(LOGOUT_FLAG);
      const parts = name.trim().split(/\s+/);
      const created = await signUp.password({
        emailAddress: normalizedEmail,
        password,
        firstName: parts[0] || name.trim(),
        lastName: parts.slice(1).join(" ") || undefined,
      });
      if (created.error) {
        onError(formatClerkError(created.error, "Could not start sign-up."));
        return;
      }
      const sent = await signUp.verifications.sendEmailCode();
      if (sent.error) {
        onError(formatClerkError(sent.error, "Could not send verification code."));
        return;
      }
      setPendingOtp(true);
    } catch (err) {
      onError(formatClerkError(err, "Signup failed."));
    } finally {
      setBusy(false);
    }
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signUp) return;
    onError("");
    setBusy(true);
    try {
      const verified = await signUp.verifications.verifyEmailCode({ code: code.trim() });
      if (verified.error) {
        onError(formatClerkError(verified.error, "Invalid or expired verification code."));
        return;
      }
      if (signUp.status !== "complete") {
        onError("Verification incomplete. Please check the 6-digit code and try again.");
        return;
      }

      sessionStorage.setItem(OTP_IN_PROGRESS_FLAG, "1");
      const finalized = await signUp.finalize();
      if (finalized.error) {
        sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
        onError(formatClerkError(finalized.error, "Could not finalize verified session."));
        return;
      }

      const clerkWin = window as unknown as {
        Clerk?: { session?: { getToken: () => Promise<string | null> } };
      };
      const jwt = (await clerkWin.Clerk?.session?.getToken()) || (await getToken());
      if (!jwt) throw new Error("Verified session created, but could not fetch token.");

      const res = await api.clerkExchange(jwt);
      setStoredToken(res.token);
      const updated = await api.updateProfile({
        name: name.trim() || res.user.name,
        city,
        address: address.trim(),
        diet,
        allergens,
        default_budget: budget,
      });
      sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
      onAuthenticated(updated);
    } catch (err) {
      sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
      onError(formatClerkError(err, "Verification failed."));
    } finally {
      setBusy(false);
    }
  };

  if (pendingOtp) {
    return (
      <form onSubmit={(e) => void verifyOtp(e)} className="space-y-3.5">
        <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-3 py-2">
          We sent a 6-digit verification code to <strong>{email}</strong>. Enter it below to
          confirm you own this email.
        </div>
        <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2">
          Don&apos;t see it in your Primary Inbox? Please check your <strong>Spam / Promotions</strong>{" "}
          folder and mark it <strong>Not spam</strong>.
        </div>
        <div>
          <label className="text-xs font-medium text-stone-600">Verification code</label>
          <input
            required
            inputMode="numeric"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="123456"
            className="mt-1 w-full px-3 py-2 text-sm tracking-widest font-mono border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
        <button
          type="submit"
          disabled={busy || code.trim().length < 6}
          className="w-full py-2.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm transition disabled:opacity-60"
        >
          {busy ? "Verifying..." : "Verify email & create account"}
        </button>
        <button
          type="button"
          onClick={() => setPendingOtp(false)}
          className="w-full py-1.5 text-xs text-stone-500 hover:text-stone-800"
        >
          Change email address
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={(e) => void startSignup(e)} className="space-y-3">
      <div>
        <label className="text-xs font-medium text-stone-600">Full name</label>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          placeholder="Riya Verma"
        />
      </div>
      <div>
        <label className="text-xs font-medium text-stone-600">Email (OTP will be sent)</label>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          placeholder="you@gmail.com"
        />
      </div>
      <div>
        <label className="text-xs font-medium text-stone-600">Password</label>
        <input
          type="password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          placeholder="Min 8 characters"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-medium text-stone-600">City</label>
          <select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="mt-1 w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg bg-white"
          >
            {ALL_CITIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs font-medium text-stone-600">Diet</label>
          <select
            value={diet}
            onChange={(e) => setDiet(e.target.value as DietType)}
            className="mt-1 w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg bg-white"
          >
            <option value="veg">Veg</option>
            <option value="jain">Jain</option>
            <option value="eggetarian">Eggetarian</option>
            <option value="nonveg">Non-Veg</option>
          </select>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div className="col-span-2">
          <label className="text-xs font-medium text-stone-600">Delivery address</label>
          <input
            required
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
          />
        </div>
        <div>
          <label className="text-xs font-medium text-stone-600">Budget (₹)</label>
          <input
            type="number"
            min={50}
            max={50000}
            value={budget}
            onChange={(e) => setBudget(Number(e.target.value))}
            className="mt-1 w-full px-2.5 py-2 text-sm border border-stone-300 rounded-lg"
          />
        </div>
      </div>
      <div>
        <label className="text-xs font-medium text-stone-600">Allergens to block</label>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {ALL_ALLERGENS.map((a) => (
            <button
              type="button"
              key={a}
              onClick={() => toggleAllergen(a)}
              className={`px-2.5 py-1 rounded-full text-xs border transition ${
                allergens.includes(a)
                  ? "bg-rose-50 border-rose-400 text-rose-700 font-medium"
                  : "bg-stone-50 border-stone-200 text-stone-600"
              }`}
            >
              {a.replace("_", " ")}
            </button>
          ))}
        </div>
      </div>

      <button
        type="submit"
        disabled={busy || !signUp}
        className="w-full py-2.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm transition disabled:opacity-60"
      >
        {busy ? "Sending code..." : "Send verification code"}
      </button>
    </form>
  );
}

interface ClerkSignInProps {
  email: string;
  password: string;
  setEmail: (v: string) => void;
  setPassword: (v: string) => void;
  busy: boolean;
  setBusy: (v: boolean) => void;
  error: string | null;
  setError: (v: string | null) => void;
  onForgotPassword: () => void;
  onAuthenticated: (user: UserProfile) => void;
}

/**
 * Unified Sign-In form when Clerk is enabled:
 * tries local backend auth first (demo / SQLite users), then Clerk password auth over HTTPS.
 */
export function ClerkSignInForm({
  email,
  password,
  setEmail,
  setPassword,
  busy,
  setBusy,
  error,
  setError,
  onForgotPassword,
  onAuthenticated,
}: ClerkSignInProps) {
  const { signIn } = useSignIn();
  const { getToken } = useAuth();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const normalizedEmail = email.trim().toLowerCase();
    try {
      // 1) Try local backend login first (supports demo accounts & SMTP/local users).
      try {
        const res = await api.login(normalizedEmail, password);
        setStoredToken(res.token);
        onAuthenticated(res.user);
        return;
      } catch {
        // Fall through to Clerk password auth.
      }

      if (!signIn) {
        setError("Invalid email or password.");
        return;
      }

      // 2) Authenticate via Clerk Core 3 over HTTPS.
      sessionStorage.removeItem(LOGOUT_FLAG);
      sessionStorage.setItem(OTP_IN_PROGRESS_FLAG, "1");
      await signIn.reset().catch(() => {});
      const attempt = await signIn.password({
        emailAddress: normalizedEmail,
        password,
      });
      if (attempt.error) {
        sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
        setError(formatClerkError(attempt.error, "Invalid email or password."));
        return;
      }
      if (signIn.status !== "complete") {
        sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
        setError(
          "Sign-in needs extra verification. Try 'Continue with Google' or 'Forgot password?'."
        );
        return;
      }

      const finalized = await signIn.finalize();
      if (finalized.error) {
        sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
        setError(formatClerkError(finalized.error, "Could not finalize sign-in session."));
        return;
      }

      const clerkWin = window as unknown as {
        Clerk?: { session?: { getToken: () => Promise<string | null> } };
      };
      const jwt = (await clerkWin.Clerk?.session?.getToken()) || (await getToken());
      if (!jwt) {
        sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
        throw new Error("Signed in, but could not fetch session token.");
      }

      const res = await api.clerkExchange(jwt);
      setStoredToken(res.token);
      sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
      onAuthenticated(res.user);
    } catch (err) {
      sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
      setError(formatClerkError(err, "Invalid email or password."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
      <div>
        <label className="text-xs font-medium text-stone-600">Email</label>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          placeholder="you@example.com"
        />
      </div>
      <div>
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-stone-600">Password</label>
          <button
            type="button"
            onClick={onForgotPassword}
            className="text-xs font-medium text-brand-600 hover:underline"
          >
            Forgot password?
          </button>
        </div>
        <input
          type="password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          placeholder="••••••••"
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
        {busy ? "Please wait..." : "Sign in"}
      </button>
    </form>
  );
}

interface ClerkForgotProps {
  initialEmail: string;
  autoSendOnMount?: boolean;
  onBack: () => void;
  onSuccess: (message: string, resetEmail: string) => void;
}

/**
 * 3-step Clerk HTTPS Forgot Password flow (works on Render free tier — no SMTP needed!):
 * 1) Send 6-digit OTP -> 2) Verify OTP -> 3) New Password + Confirm Password -> back to Sign in.
 */
export function ClerkForgotPasswordForm({
  initialEmail,
  autoSendOnMount = false,
  onBack,
  onSuccess,
}: ClerkForgotProps) {
  const { signIn } = useSignIn();
  const { signOut } = useClerk();

  const [step, setStep] = useState<"email" | "otp" | "password">("email");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [autoSent, setAutoSent] = useState(false);

  const sendCode = async (targetEmail: string) => {
    if (!signIn) return;
    const normalized = targetEmail.trim().toLowerCase();
    if (!normalized) {
      setError("Please enter your registered email address.");
      return;
    }
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await signIn.reset().catch(() => {});
      const created = await signIn.create({ identifier: normalized });
      if (created.error) {
        setError(formatClerkError(created.error, "Could not find an account for this email."));
        return;
      }
      const sent = await signIn.resetPasswordEmailCode.sendCode();
      if (sent.error) {
        setError(formatClerkError(sent.error, "Could not send password reset OTP."));
        return;
      }
      setInfo(`A 6-digit reset OTP has been sent to ${normalized}.`);
      setStep("otp");
    } catch (err) {
      setError(formatClerkError(err, "Could not send password reset OTP."));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (autoSendOnMount && !autoSent && signIn && initialEmail.trim()) {
      setAutoSent(true);
      void sendCode(initialEmail);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSendOnMount, autoSent, signIn]);

  const verifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signIn) return;
    setError(null);
    setBusy(true);
    try {
      const verified = await signIn.resetPasswordEmailCode.verifyCode({ code: code.trim() });
      if (verified.error) {
        setError(formatClerkError(verified.error, "Invalid or expired OTP code."));
        return;
      }
      setInfo("OTP verified! Set your new password below.");
      setStep("password");
    } catch (err) {
      setError(formatClerkError(err, "Invalid or expired OTP code."));
    } finally {
      setBusy(false);
    }
  };

  const submitNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signIn) return;
    setError(null);
    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      sessionStorage.setItem(OTP_IN_PROGRESS_FLAG, "1");
      const res = await signIn.resetPasswordEmailCode.submitPassword({
        password: newPassword,
        signOutOfOtherSessions: true,
      });
      if (res.error) {
        sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
        setError(formatClerkError(res.error, "Could not update password."));
        return;
      }
      await signIn.reset().catch(() => {});
      await signOut().catch(() => {});
      sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
      onSuccess(
        "Password updated! Please sign in with your new password.",
        email.trim().toLowerCase()
      );
    } catch (err) {
      sessionStorage.removeItem(OTP_IN_PROGRESS_FLAG);
      setError(formatClerkError(err, "Could not update password."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3.5">
      <div>
        <h3 className="text-sm font-bold text-stone-900">Reset your password</h3>
        <p className="text-xs text-stone-500 mt-0.5">
          {step === "email" && "Enter your account email to receive a 6-digit OTP."}
          {step === "otp" && "Enter the 6-digit OTP sent to your email."}
          {step === "password" && "Create a new password for your account."}
        </p>
      </div>

      {info && (
        <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-3 py-2">
          {info}
        </div>
      )}

      {step === "otp" && (
        <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2">
          Don&apos;t see it in your Primary Inbox? Check <strong>Spam / Promotions</strong> and mark{" "}
          <strong>Not spam</strong>.
        </div>
      )}

      {step === "email" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendCode(email);
          }}
          className="space-y-3"
        >
          <div>
            <label className="text-xs font-medium text-stone-600">Email</label>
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
            disabled={busy || !signIn}
            className="w-full py-2.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm transition disabled:opacity-60"
          >
            {busy ? "Sending OTP..." : "Send reset OTP"}
          </button>
        </form>
      )}

      {step === "otp" && (
        <form onSubmit={(e) => void verifyCode(e)} className="space-y-3">
          <div>
            <label className="text-xs font-medium text-stone-600">6-digit OTP</label>
            <input
              required
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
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
            {busy ? "Verifying..." : "Verify OTP"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void sendCode(email)}
            className="w-full py-1 text-xs text-brand-600 hover:underline disabled:opacity-50"
          >
            Resend OTP
          </button>
        </form>
      )}

      {step === "password" && (
        <form onSubmit={(e) => void submitNewPassword(e)} className="space-y-3">
          <div>
            <label className="text-xs font-medium text-stone-600">New Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min 8 characters"
              className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-stone-600">Confirm Password</label>
            <input
              type="password"
              required
              minLength={8}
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
        Back to sign in
      </button>
    </div>
  );
}
