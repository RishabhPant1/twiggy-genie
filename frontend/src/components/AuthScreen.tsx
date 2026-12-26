import { useEffect, useState } from "react";
import { ShieldCheck, Sparkles, UtensilsCrossed } from "lucide-react";
import { api, setStoredToken } from "../api";
import {
  ClerkEmailSignupForm,
  ClerkForgotPasswordForm,
  ClerkGoogleButton,
  ClerkSignInForm,
} from "./ClerkGoogleButton";
import { ForgotPasswordForm } from "./ForgotPasswordForm";
import { SmtpOtpSignupForm } from "./SmtpOtpSignupForm";
import { ALL_ALLERGENS, ALL_CITIES, type DietType, type UserProfile } from "../types";

const hasClerk = Boolean((import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || "").trim());

interface Props {
  onAuthenticated: (user: UserProfile) => void;
}

export function AuthScreen({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("42 Indiranagar 100 Feet Road, Bengaluru");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState(500);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [forgotMode, setForgotMode] = useState(false);
  const [smtpOtpEnabled, setSmtpOtpEnabled] = useState(false);
  const [smtpFromEmail, setSmtpFromEmail] = useState<string | null>(null);

  useEffect(() => {
    void api
      .authConfig()
      .then((cfg) => {
        setSmtpOtpEnabled(Boolean(cfg.smtp_otp_enabled));
        setSmtpFromEmail(cfg.smtp_from_email);
      })
      .catch(() => {});
  }, []);

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === "login"
          ? await api.login(email, password)
          : await api.signup({
              email,
              password,
              name,
              city,
              address,
              diet,
              allergens,
              default_budget: budget,
            });
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  };

  const quickDemoLogin = async (demoEmail: string) => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.login(demoEmail, "TwiggyDemo123!");
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-canvas">
      <div className="w-full max-w-4xl grid md:grid-cols-2 bg-white rounded-2xl shadow-xl border border-stone-200 dark:border-stone-700 overflow-hidden">
        {/* Left brand panel */}
        <div className="bg-stone-950 text-white p-8 flex flex-col justify-between md:border-r md:border-stone-800">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-500/20 text-brand-100 text-xs font-medium mb-6">
              <Sparkles className="w-3.5 h-3.5" />
              MCP-Native Food Ordering
            </div>
            <div className="flex items-center gap-2.5 mb-3">
              <div className="w-10 h-10 rounded-xl bg-brand-500 flex items-center justify-center">
                <UtensilsCrossed className="w-5 h-5 text-white" />
              </div>
              <h1 className="text-2xl font-bold tracking-tight">Twiggy Genie</h1>
            </div>
            <p className="text-stone-300 text-sm leading-relaxed mt-3">
              Order safely in English or Hinglish from 120 restaurants across 6 cities —
              powered by the exact same <code className="text-brand-100">/mcp</code> tools
              used by Claude, Cursor, and MCP Inspector.
            </p>
          </div>

          <div className="space-y-3 mt-8 pt-6 border-t border-stone-800 text-xs text-stone-300">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>Code-enforced allergen, diet & closed-restaurant guardrails</span>
            </div>
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>Server-bound confirmation_id & ₹2,000 high-value re-confirm</span>
            </div>
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>Prompt-injection quarantine on untrusted menu descriptions</span>
            </div>
          </div>
        </div>

        {/* Right auth form */}
        <div className="p-8">
          {hasClerk && (
            <ClerkGoogleButton
              onAuthenticated={onAuthenticated}
              onError={(msg) => setError(msg || null)}
            />
          )}

          <div className="flex gap-2 p-1 bg-stone-100 rounded-lg mb-6">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setForgotMode(false);
                setError(null);
              }}
              className={`flex-1 py-1.5 text-sm font-medium rounded-md transition ${
                mode === "login" ? "bg-white text-stone-900 shadow-sm" : "text-stone-500"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setForgotMode(false);
                setError(null);
                setNotice(null);
              }}
              className={`flex-1 py-1.5 text-sm font-medium rounded-md transition ${
                mode === "signup" ? "bg-white text-stone-900 shadow-sm" : "text-stone-500"
              }`}
            >
              Create account
            </button>
          </div>

          {notice && mode === "login" && !forgotMode && (
            <div className="mb-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              {notice}
            </div>
          )}

          {forgotMode && mode === "login" ? (
            smtpOtpEnabled ? (
              <ForgotPasswordForm
                initialEmail={email}
                autoSendOnMount={Boolean(email.trim())}
                onBack={() => setForgotMode(false)}
                onSuccess={(msg, resetEmail) => {
                  setEmail(resetEmail);
                  setPassword("");
                  setForgotMode(false);
                  setError(null);
                  setNotice(msg);
                }}
              />
            ) : (
              <ClerkForgotPasswordForm
                initialEmail={email}
                autoSendOnMount={Boolean(email.trim())}
                onBack={() => setForgotMode(false)}
                onSuccess={(msg, resetEmail) => {
                  setEmail(resetEmail);
                  setPassword("");
                  setForgotMode(false);
                  setError(null);
                  setNotice(msg);
                }}
              />
            )
          ) : smtpOtpEnabled && mode === "signup" ? (
            <div className="space-y-3">
              <SmtpOtpSignupForm
                fromEmail={smtpFromEmail}
                onAuthenticated={onAuthenticated}
                onError={(msg) => setError(msg || null)}
              />
              {error && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}
            </div>
          ) : hasClerk && mode === "signup" ? (
            <div className="space-y-3">
              <ClerkEmailSignupForm
                onAuthenticated={onAuthenticated}
                onError={(msg) => setError(msg || null)}
              />
              {error && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}
            </div>
          ) : hasClerk && !smtpOtpEnabled && mode === "login" ? (
            <ClerkSignInForm
              email={email}
              password={password}
              setEmail={setEmail}
              setPassword={setPassword}
              busy={busy}
              setBusy={setBusy}
              error={error}
              setError={setError}
              onForgotPassword={() => {
                setError(null);
                setNotice(null);
                setForgotMode(true);
              }}
              onAuthenticated={onAuthenticated}
            />
          ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === "signup" && (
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
            )}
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
                {mode === "login" && smtpOtpEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setForgotMode(true);
                    }}
                    className="text-xs font-medium text-brand-600 hover:underline"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                placeholder={mode === "signup" ? "Min 8 characters" : "••••••••"}
              />
            </div>

            {mode === "signup" && (
              <>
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
              </>
            )}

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
              {busy ? "Please wait..." : mode === "login" ? "Sign in" : "Create account & start"}
            </button>
          </form>
          )}

          <div className="mt-6 pt-5 border-t border-stone-200">
            <p className="text-xs font-medium text-stone-500 mb-2.5">One-click demo accounts</p>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => quickDemoLogin("demo.veg@twiggy.dev")}
                className="text-left px-3 py-2 rounded-lg border border-stone-200 hover:border-brand-500 hover:bg-brand-50/40 transition text-xs"
              >
                <span className="font-semibold text-stone-800">Veg • No Peanuts (Bengaluru)</span>
                <span className="block text-stone-500">demo.veg@twiggy.dev</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => quickDemoLogin("demo.jain@twiggy.dev")}
                className="text-left px-3 py-2 rounded-lg border border-stone-200 hover:border-brand-500 hover:bg-brand-50/40 transition text-xs"
              >
                <span className="font-semibold text-stone-800">Jain • Gluten-Free (Mumbai)</span>
                <span className="block text-stone-500">demo.jain@twiggy.dev</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
