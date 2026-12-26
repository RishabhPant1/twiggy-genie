import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Clock, Flame, Plus, Search, ShieldAlert, ShieldCheck, Star } from "lucide-react";
import { api } from "../api";
import type { CartData, Dish, Restaurant } from "../types";

interface Props {
  userCity: string;
  onCartUpdated: (cart: CartData) => void;
}

export function BrowsePanel({ userCity, onCartUpdated }: Props) {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selected, setSelected] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [includeClosed, setIncludeClosed] = useState(true);
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);

  const filteredRestaurants = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return restaurants;
    return restaurants.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.cuisine.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q)
    );
  }, [restaurants, query]);

  const filteredDishes = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return dishes;
    return dishes.filter((d) => d.name.toLowerCase().includes(q));
  }, [dishes, query]);

  const loadRestaurants = async () => {
    setLoading(true);
    try {
      const res = await api.getRestaurants({
        city: userCity,
        cuisine: cuisine || undefined,
        include_closed: includeClosed,
        limit: 24,
      });
      setRestaurants(res.restaurants);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelected(null);
    void loadRestaurants();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userCity, includeClosed, cuisine]);

  const openMenu = async (r: Restaurant) => {
    setLoading(true);
    setToast(null);
    setQuery("");
    try {
      const res = await api.getMenu(r.id);
      setSelected(res.restaurant);
      setDishes(res.dishes);
    } finally {
      setLoading(false);
    }
  };

  const addDish = async (dish: Dish) => {
    setToast(null);
    try {
      const cart = await api.addToCart(dish.id, 1);
      onCartUpdated(cart);
      setToast({ text: `Added ${dish.name} to cart.`, ok: true });
    } catch (err) {
      setToast({
        text: err instanceof Error ? err.message : "Guardrail blocked this item.",
        ok: false,
      });
    }
  };

  return (
    <div className="h-full flex flex-col bg-white rounded-2xl border border-stone-200 overflow-hidden">
      <div className="p-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
        {selected ? (
          <button
            onClick={() => {
              setSelected(null);
              setQuery("");
              setToast(null);
            }}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone-700 hover:text-brand-600"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to {userCity} restaurants
          </button>
        ) : (
          <div>
            <h2 className="text-sm font-bold text-stone-900">{userCity} Restaurants</h2>
            <p className="text-xs text-stone-500">
              Browse open kitchens and dishes tailored to your dietary preferences.
            </p>
          </div>
        )}

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={selected ? "Search dishes..." : "Search restaurants..."}
              className="pl-8 pr-2.5 py-1.5 text-xs border border-stone-200 rounded-lg bg-stone-50 w-44 sm:w-52 focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          {!selected && (
            <>
              <select
                value={cuisine}
                onChange={(e) => setCuisine(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-stone-200 rounded-lg bg-stone-50"
              >
                <option value="">All cuisines</option>
                {["South Indian", "North Indian", "Biryani", "Chinese", "Street Food", "Healthy", "Desserts", "Seafood"].map(
                  (c) => (
                    <option key={c} value={c}>{c}</option>
                  )
                )}
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeClosed}
                  onChange={(e) => setIncludeClosed(e.target.checked)}
                  className="rounded border-stone-300"
                />
                Show closed
              </label>
            </>
          )}
        </div>
      </div>

      {toast && (
        <div
          className={`mx-4 mt-3 px-3 py-2 rounded-lg text-xs border flex items-center gap-2 ${
            toast.ok
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {toast.ok ? <ShieldCheck className="w-4 h-4 shrink-0" /> : <ShieldAlert className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto scrollbar-thin p-4">
        {loading ? (
          <p className="text-sm text-stone-500 text-center py-10">Loading...</p>
        ) : selected ? (
          <div>
            <div className="mb-4 pb-3 border-b border-stone-100">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-bold">{selected.name}</h3>
                <span className="text-xs px-2 py-0.5 rounded bg-stone-100 text-stone-600">{selected.id}</span>
                {!selected.is_open && (
                  <span className="text-xs px-2 py-0.5 rounded bg-rose-100 text-rose-700 font-medium">Closed</span>
                )}
                {selected.untrusted_content_sanitized && (
                  <span className="text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                    Menu note filtered
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-500 mt-1">{selected.description}</p>
            </div>

            {filteredDishes.length === 0 ? (
              <p className="text-xs text-stone-500 text-center py-8">
                No dishes match &ldquo;{query}&rdquo;.
              </p>
            ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              {filteredDishes.map((dish) => (
                <div
                  key={dish.id}
                  className={`p-3 rounded-xl border transition ${
                    dish.safe_for_user
                      ? "border-stone-200 bg-white"
                      : "border-rose-200 bg-rose-50/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${
                            dish.veg_type === "veg"
                              ? "bg-emerald-600"
                              : dish.veg_type === "egg"
                              ? "bg-amber-500"
                              : "bg-rose-600"
                          }`}
                        />
                        <span className="text-sm font-semibold text-stone-900">{dish.name}</span>
                        {dish.jain_friendly && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium">
                            Jain
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-stone-500 mt-1 flex items-center gap-2">
                        <span className="font-semibold text-stone-800">₹{dish.price}</span>
                        <span>• {dish.prep_minutes}m prep</span>
                        <span className="inline-flex items-center gap-0.5">
                          <Flame className="w-3 h-3 text-orange-500" />
                          {dish.spice_level}/5
                        </span>
                      </div>
                      {dish.allergens.length > 0 && (
                        <div className="text-[11px] text-stone-500 mt-1">
                          Allergens: {dish.allergens.join(", ")}
                        </div>
                      )}
                      {!dish.safe_for_user && (
                        <div className="text-[11px] text-rose-700 font-medium mt-1">
                          Blocked: {dish.blocked_reasons.join("; ")}
                        </div>
                      )}
                    </div>
                    <button
                      onClick={() => addDish(dish)}
                      className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                        dish.safe_for_user && selected.is_open
                          ? "bg-brand-50 text-brand-700 hover:bg-brand-500 hover:text-white"
                          : "bg-stone-100 text-stone-600 hover:bg-rose-100 hover:text-rose-700"
                      }`}
                      title={
                        dish.safe_for_user && selected.is_open
                          ? "Add to cart"
                          : "Unavailable for your dietary profile or store hours"
                      }
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </div>
              ))}
            </div>
            )}
          </div>
        ) : filteredRestaurants.length === 0 ? (
          <p className="text-xs text-stone-500 text-center py-10">
            No restaurants match &ldquo;{query}&rdquo;.
          </p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {filteredRestaurants.map((r) => (
              <button
                key={r.id}
                onClick={() => openMenu(r)}
                className="text-left p-3.5 rounded-xl border border-stone-200 hover:border-brand-500 hover:shadow-sm transition bg-white"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-bold text-stone-900">{r.name}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-500">{r.id}</span>
                    </div>
                    <p className="text-xs text-stone-500 mt-0.5">{r.cuisine}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                    <Star className="w-3 h-3 fill-emerald-600" />
                    {r.rating}
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap mt-2.5 text-[11px] text-stone-600">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {r.eta_minutes} min
                  </span>
                  <span>• {r.distance_km} km</span>
                  {r.safe_dish_count !== undefined && (
                    <span>• {r.safe_dish_count} safe dishes</span>
                  )}
                  {!r.is_open && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-medium">Closed</span>
                  )}
                  {r.untrusted_content_sanitized && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                      Note filtered
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
