import { useState } from "react";
import { Trash2, X } from "lucide-react";
import { api } from "../api";
import { ALL_ALLERGENS, ALL_CITIES, type DietType, type UserProfile } from "../types";

interface Props {
  user: UserProfile;
  onClose: () => void;
  onSaved: (updated: UserProfile) => void;
  onDeleted: () => void;
}

const DEMO_EMAILS = new Set(["demo.veg@twiggy.dev", "demo.jain@twiggy.dev"]);

export function ProfileModal({ user, onClose, onSaved, onDeleted }: Props) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.default_budget);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const isDemo = DEMO_EMAILS.has(user.email.toLowerCase());

  const handleDeleteAccount = async () => {
    setDeleting(true);
    setErr(null);
    try {
      await api.deleteProfile();
      onDeleted();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Could not delete account");
    } finally {
      setDeleting(false);
    }
  };

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const updated = await api.updateProfile({
        name,
        city,
        address,
        diet,
        allergens,
        default_budget: budget,
      });
      onSaved(updated);
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Could not update profile");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-stone-200 w-full max-w-md max-h-[90vh] overflow-y-auto scrollbar-thin p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold">Profile & Safety Rules</h2>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-stone-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={save} className="space-y-4">
          <div>
            <label className="text-xs font-medium text-stone-600">Name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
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
          <div>
            <label className="text-xs font-medium text-stone-600">Saved delivery address</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-stone-600">Default budget (₹)</label>
            <input
              type="number"
              min={50}
              max={50000}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
              className="mt-1 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-stone-600">Blocked allergens</label>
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

          {err && <p className="text-xs text-rose-600">{err}</p>}

          <div className="flex gap-2 justify-end pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm rounded-lg border border-stone-200 hover:bg-stone-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm rounded-lg bg-brand-500 text-white font-semibold hover:bg-brand-600 disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save profile"}
            </button>
          </div>
        </form>

        {/* Danger Zone: Delete Account */}
        <div className="mt-5 pt-4 border-t border-stone-200">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-rose-700">Delete account</p>
              <p className="text-[11px] text-stone-500">
                {isDemo
                  ? "Shared demo accounts cannot be deleted."
                  : "Permanently deletes your profile, cart, orders, and chat history."}
              </p>
            </div>
            {!confirmDelete && (
              <button
                type="button"
                disabled={isDemo}
                onClick={() => setConfirmDelete(true)}
                className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            )}
          </div>

          {confirmDelete && !isDemo && (
            <div className="mt-3 p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2.5">
              <p className="text-[11px] text-rose-800">
                Type <strong>DELETE</strong> to permanently remove{" "}
                <strong>{user.email}</strong>. This cannot be undone.
              </p>
              <input
                value={deleteText}
                onChange={(e) => setDeleteText(e.target.value)}
                placeholder="Type DELETE to confirm"
                className="w-full px-3 py-1.5 text-xs border border-rose-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(false);
                    setDeleteText("");
                  }}
                  className="px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting || deleteText.trim().toUpperCase() !== "DELETE"}
                  onClick={() => void handleDeleteAccount()}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {deleting ? "Deleting..." : "Confirm delete"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
