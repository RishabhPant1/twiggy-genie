import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Lock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Truck,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import type { CartData, OrderData, OrderPreview } from "../types";

const LIFECYCLE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

interface Props {
  cart: CartData | null;
  activeOrder: OrderData | null;
  onCartUpdated: (cart: CartData) => void;
  onOrderPlaced: (order: OrderData) => void;
  onOrderUpdated: (order: OrderData) => void;
  onBrowseMenu?: () => void;
  onViewOrders?: () => void;
}

export function CartAndTracker({
  cart,
  activeOrder,
  onCartUpdated,
  onOrderPlaced,
  onOrderUpdated,
  onBrowseMenu,
  onViewOrders,
}: Props) {
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [highValueAck, setHighValueAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changeQty = async (dishId: string, nextQty: number) => {
    setError(null);
    setPreview(null);
    try {
      const updated = await api.updateCartItem(dishId, nextQty);
      onCartUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update cart");
    }
  };

  const handleClear = async () => {
    setPreview(null);
    setError(null);
    const updated = await api.clearCart();
    onCartUpdated(updated);
  };

  const handlePreview = async () => {
    setError(null);
    setHighValueAck(false);
    setBusy(true);
    try {
      const res = await api.previewOrder();
      setPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preview failed");
    } finally {
      setBusy(false);
    }
  };

  const handlePlace = async () => {
    if (!preview) return;
    setError(null);
    setBusy(true);
    try {
      const order = await api.placeOrder(preview.confirmation_id, highValueAck);
      setPreview(null);
      setHighValueAck(false);
      onOrderPlaced(order);
      onCartUpdated(await api.getCart());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Order failed");
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!activeOrder) return;
    setError(null);
    try {
      const updated = await api.cancelOrder(activeOrder.order_id);
      onOrderUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancel failed");
    }
  };

  const stepIndex = activeOrder ? LIFECYCLE.indexOf(activeOrder.status) : -1;
  const cancellable =
    activeOrder && ["PLACED", "ACCEPTED", "PREPARING"].includes(activeOrder.status);

  return (
    <div className="flex flex-col gap-4 h-full overflow-y-auto scrollbar-thin">
      {/* Live Cart Card */}
      <div className="bg-white rounded-2xl border border-stone-200 p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-brand-500" />
            <h2 className="text-sm font-bold text-stone-900">Live Cart</h2>
          </div>
          {cart && !cart.empty && (
            <button
              onClick={handleClear}
              className="text-xs text-stone-400 hover:text-rose-600 inline-flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
        </div>

        {!cart || cart.empty ? (
          <div className="py-7 text-center">
            <div className="w-11 h-11 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mx-auto mb-2.5">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <p className="text-xs font-semibold text-stone-700">Your cart is empty</p>
            <p className="text-[11px] text-stone-500 mt-1 max-w-[200px] mx-auto">
              Ask Genie to pick dishes or browse restaurants manually.
            </p>
            {onBrowseMenu && (
              <button
                type="button"
                onClick={onBrowseMenu}
                className="mt-3.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-stone-50 hover:border-brand-500 hover:text-brand-600 text-xs font-medium text-stone-700 transition"
              >
                Browse menu
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="text-xs bg-stone-50 rounded-lg px-3 py-2 border border-stone-100">
              <div className="font-semibold text-stone-800">{cart.restaurant?.name}</div>
              <div className="text-stone-500 flex items-center gap-1.5 mt-0.5">
                <Clock className="w-3 h-3" />
                ETA ~{cart.eta_minutes} min • {cart.restaurant?.distance_km} km
              </div>
            </div>

            <div className="space-y-2">
              {cart.items.map((item) => (
                <div key={item.dish_id} className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-stone-800 truncate">{item.name}</p>
                    <p className="text-stone-500">₹{item.unit_price_inr} each</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => changeQty(item.dish_id, item.quantity - 1)}
                      className="w-6 h-6 rounded border border-stone-200 flex items-center justify-center hover:bg-stone-100"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-4 text-center font-semibold">{item.quantity}</span>
                    <button
                      onClick={() => changeQty(item.dish_id, item.quantity + 1)}
                      className="w-6 h-6 rounded border border-stone-200 flex items-center justify-center hover:bg-stone-100"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <span className="w-12 text-right font-semibold">₹{item.line_total_inr}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-stone-100 pt-2.5 space-y-1 text-xs">
              <div className="flex justify-between text-stone-500">
                <span>Subtotal</span>
                <span>₹{cart.subtotal_inr}</span>
              </div>
              <div className="flex justify-between text-stone-500">
                <span>Delivery fee</span>
                <span>₹{cart.delivery_fee_inr}</span>
              </div>
              <div className="flex justify-between font-bold text-stone-900 text-sm pt-1">
                <span>Total</span>
                <span>₹{cart.total_inr}</span>
              </div>
            </div>

            {(cart.exceeds_default_budget || cart.requires_high_value_confirm) && (
              <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-2.5 py-2 flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  {cart.requires_high_value_confirm
                    ? "High-value order (>₹2,000): extra confirmation required."
                    : `Above your default budget of ₹${cart.default_budget_inr}.`}
                </span>
              </div>
            )}

            {!preview ? (
              <button
                disabled={busy}
                onClick={handlePreview}
                className="w-full py-2 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold transition disabled:opacity-60"
              >
                {busy ? "Validating..." : "Preview Order"}
              </button>
            ) : (
              <div className="bg-brand-50 border border-brand-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-brand-700 font-semibold">
                    Ready to confirm your order
                  </span>
                  <span
                    title={`Confirmation ID: ${preview.confirmation_id}`}
                    className="text-[10px] text-stone-500 font-medium"
                  >
                    Locked 5m
                  </span>
                </div>
                <div className="text-[11px] text-stone-600">
                  Delivering to: <span className="font-medium">{preview.cart.delivery_address}</span>
                </div>
                {preview.requires_high_value_confirm && (
                  <label className="flex items-start gap-2 text-[11px] text-amber-900 bg-amber-50 p-2 rounded border border-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={highValueAck}
                      onChange={(e) => setHighValueAck(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>I explicitly re-confirm placing this order above ₹2,000.</span>
                  </label>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPreview(null);
                      setHighValueAck(false);
                      setError(null);
                    }}
                    title="Close confirmation preview (items stay in cart)"
                    className="flex-1 py-1.5 rounded-lg bg-white border border-stone-200 hover:bg-stone-50 hover:border-stone-300 active:scale-[0.99] text-stone-700 text-xs font-medium transition cursor-pointer disabled:opacity-50"
                  >
                    Cancel preview
                  </button>
                  <button
                    type="button"
                    disabled={busy || (preview.requires_high_value_confirm && !highValueAck)}
                    onClick={handlePlace}
                    className="flex-1 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 active:scale-[0.99] text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                  >
                    Confirm & Order
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="mt-2.5 text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-2">
            {error}
          </div>
        )}
      </div>

      {/* Live Order Tracker (SSE) */}
      {activeOrder && (
        <div className="bg-white rounded-2xl border border-stone-200 p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-emerald-600" />
              <h2 className="text-sm font-bold text-stone-900">Live Order</h2>
            </div>
            <span className="text-[11px] font-mono bg-stone-100 px-2 py-0.5 rounded">
              {activeOrder.order_id}
            </span>
          </div>

          <p className="text-xs text-stone-600 mb-3">
            <span className="font-semibold text-stone-800">{activeOrder.restaurant_name}</span> • ₹
            {activeOrder.total_inr} • ETA {activeOrder.eta_minutes}m
          </p>

          {activeOrder.status === "CANCELLED" ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                <XCircle className="w-4 h-4 shrink-0" />
                <span>Order cancelled</span>
              </div>
              {onViewOrders && (
                <button
                  type="button"
                  onClick={onViewOrders}
                  className="w-full py-1.5 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-xs font-medium text-stone-700 transition"
                >
                  View order history
                </button>
              )}
            </div>
          ) : (
            <div className="relative space-y-2.5 pl-1">
              <div className="absolute left-[11px] top-2 bottom-2 w-px bg-stone-200" />
              {LIFECYCLE.map((st, idx) => {
                const done = idx <= stepIndex;
                const current = idx === stepIndex && activeOrder.status !== "DELIVERED";
                return (
                  <div key={st} className="relative flex items-center gap-2.5 text-xs">
                    <span
                      className={`relative z-10 w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                        done
                          ? "bg-emerald-600 text-white"
                          : "bg-white border border-stone-300 text-transparent"
                      } ${current ? "ring-4 ring-emerald-500/20" : ""}`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </span>
                    <span
                      className={
                        current
                          ? "font-bold text-stone-900"
                          : done
                          ? "font-medium text-stone-800"
                          : "text-stone-400"
                      }
                    >
                      {st.replace(/_/g, " ")}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {cancellable && (
            <button
              onClick={handleCancelOrder}
              className="mt-3 w-full py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-medium"
            >
              Cancel order
            </button>
          )}
        </div>
      )}

      {/* Order Protection Summary */}
      <div className="bg-white rounded-2xl border border-stone-200 p-4 mt-auto">
        <div className="flex items-center gap-2 mb-3">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-stone-700">
            Order Protection
          </h2>
        </div>
        <div className="space-y-2.5 text-[11px]">
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-stone-100">
            <span className="text-stone-500 inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-emerald-600" />
              Price &amp; cart lock
            </span>
            <span className="font-medium text-stone-800 text-right">Held for 5 mins</span>
          </div>
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-stone-100">
            <span className="text-stone-500">Large order check</span>
            <span className="font-medium text-stone-800 text-right">Extra confirm over ₹2,000</span>
          </div>
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-stone-100">
            <span className="text-stone-500">Kitchen &amp; allergen check</span>
            <span className="font-semibold text-emerald-700 text-right">Always verified</span>
          </div>
          <div className="flex items-start justify-between gap-2">
            <span className="text-stone-500">Available catalog</span>
            <span className="font-medium text-stone-800 text-right">120 kitchens • 3,000 dishes</span>
          </div>
        </div>
      </div>
    </div>
  );
}
