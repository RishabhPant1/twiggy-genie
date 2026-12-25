import { useEffect, useState } from "react";
import { api, setStoredToken } from "../api";
import { ALL_ALLERGENS, ALL_CITIES, type DietType, type UserProfile } from "../types";

interface Props {
  fromEmail: string | null;
  onAuthenticated: (user: UserProfile) => void;
  onError: (message: string) => void;
}

/**
 * Verified Sign-Up flow backed by our backend Gmail SMTP OTP sender (e.g. genietwiggy@gmail.com).
 * No user account is created until the 6-digit OTP is verified.
 */
export function SmtpOtpSignupForm({ fromEmail, onAuthenticated, onError }: Props) {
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
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const sendOtp = async () => {
    onError("");
    setBusy(true);
    try {
      await api.requestSignupOtp({
        email: email.trim().toLowerCase(),
        password,
        name: name.trim(),
        city,
        address: address.trim(),
        diet,
        allergens,
        default_budget: budget,
      });
      setPendingOtp(true);
      setCooldown(60);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not send verification code.");
    } finally {
      setBusy(false);
    }
  };

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendOtp();
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    onError("");
    setBusy(true);
    try {
      const res = await api.verifySignupOtp(email.trim().toLowerCase(), code.trim());
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Invalid verification code.");
    } finally {
      setBusy(false);
    }
  };

  if (pendingOtp) {
    return (
      <form onSubmit={(e) => void handleVerify(e)} className="space-y-3.5">
        <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-3 py-2">
          We sent a 6-digit OTP to <strong>{email}</strong>
          {fromEmail ? (
            <>
              {" "}from <strong>{fromEmail}</strong>
            </>
          ) : null}
          .
        </div>
        <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2">
          Don&apos;t see it in your Primary Inbox? Please check your <strong>Spam / Promotions</strong>{" "}
          folder and mark it <strong>Not spam</strong>.
        </div>
        <div>
          <label className="text-xs font-medium text-stone-600">6-digit verification code</label>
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
        <button
          type="submit"
          disabled={busy || code.trim().length < 6}
          className="w-full py-2.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm transition disabled:opacity-60"
        >
          {busy ? "Verifying..." : "Verify OTP & create account"}
        </button>
        <div className="flex items-center justify-between text-xs text-stone-500">
          <button
            type="button"
            onClick={() => {
              setPendingOtp(false);
              setCode("");
              onError("");
            }}
            className="hover:text-stone-800"
          >
            Change email
          </button>
          <button
            type="button"
            disabled={busy || cooldown > 0}
            onClick={() => void sendOtp()}
            className="hover:text-brand-600 disabled:opacity-50"
          >
            {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend OTP"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={(e) => void handleStart(e)} className="space-y-3">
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
          minLength={6}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
          placeholder="Min 6 characters"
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
        disabled={busy}
        className="w-full py-2.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-semibold text-sm transition disabled:opacity-60"
      >
        {busy ? "Sending OTP..." : "Send verification OTP"}
      </button>
    </form>
  );
}
