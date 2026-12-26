import { useEffect, useRef, useState } from "react";
import {
  Lock,
  LogOut,
  MessageSquare,
  Moon,
  Package,
  Plus,
  RotateCcw,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Store,
  Sun,
  Trash2,
  UtensilsCrossed,
} from "lucide-react";
import { api, getStoredToken, setStoredToken } from "./api";
import { AuthScreen } from "./components/AuthScreen";
import { BrowsePanel } from "./components/BrowsePanel";
import { CartAndTracker } from "./components/CartAndTracker";
import { ChatPanel } from "./components/ChatPanel";
import { ProfileModal } from "./components/ProfileModal";
import type {
  CartData,
  ChatMsg,
  ChatSessionSummary,
  OrderData,
  SuggestionsData,
  UserProfile,
} from "./types";

type Tab = "chat" | "browse" | "orders" | "cart";

const makeSessionId = () => `s_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

export function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<Tab>("chat");
  const [showProfile, setShowProfile] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem("twiggy_theme") === "dark";
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    localStorage.setItem("twiggy_theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  const [cart, setCart] = useState<CartData | null>(null);
  const [orders, setOrders] = useState<OrderData[]>([]);
  const [activeOrder, setActiveOrder] = useState<OrderData | null>(null);
  const [sessionId, setSessionId] = useState<string>(() => makeSessionId());
  const [chatSessions, setChatSessions] = useState<ChatSessionSummary[]>([]);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionsData | null>(null);
  const [orderNotice, setOrderNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const [reorderingId, setReorderingId] = useState<string | null>(null);
  const sseRef = useRef<EventSource | null>(null);

  const handleReorder = async (order: OrderData) => {
    setReorderingId(order.order_id);
    setOrderNotice(null);
    let added = 0;
    let lastError = "";
    try {
      for (const item of order.items) {
        try {
          const updatedCart = await api.addToCart(item.dish_id, item.quantity);
          setCart(updatedCart);
          added += 1;
        } catch (err) {
          lastError = err instanceof Error ? err.message : "Item unavailable";
        }
      }
      if (added > 0) {
        setOrderNotice({
          text:
            added === order.items.length
              ? `Added items from ${order.restaurant_name} to your cart.`
              : `Added ${added}/${order.items.length} items (${lastError}).`,
          ok: true,
        });
      } else {
        setOrderNotice({
          text: lastError || "Could not reorder these items right now.",
          ok: false,
        });
      }
    } finally {
      setReorderingId(null);
    }
  };

  const refreshSessions = async () => {
    try {
      const res = await api.listChatSessions();
      setChatSessions(res.sessions);
    } catch {
      // ignore transient errors
    }
  };

  const hydrateUserData = async (startFreshChat = true) => {
    const [cartData, orderRes, sessRes, sugData] = await Promise.all([
      api.getCart(),
      api.listOrders(),
      api.listChatSessions(),
      api.getSuggestions(),
    ]);
    setCart(cartData);
    setOrders(orderRes.orders);
    if (orderRes.orders.length > 0) setActiveOrder(orderRes.orders[0]);
    setSuggestions(sugData);
    setChatSessions(sessRes.sessions);
    if (startFreshChat) {
      // Always start on a clean new chat on sign-in; older chats stay accessible in History.
      setSessionId(makeSessionId());
      setMessages([]);
    }
  };

  const handleNewChat = () => {
    setSessionId(makeSessionId());
    setMessages([]);
  };

  const handleSelectSession = async (targetSessionId: string) => {
    const histRes = await api.getChatHistory(targetSessionId);
    setSessionId(targetSessionId);
    setMessages(
      histRes.messages.map((m) => ({
        id: `h_${m.id}`,
        role: m.role,
        content: m.content,
        toolTrace: m.meta?.tool_trace,
        metrics: m.meta?.metrics,
      }))
    );
  };

  const handleDeleteSession = async (targetSessionId: string) => {
    await api.clearChatHistory(targetSessionId);
    setChatSessions((prev) => prev.filter((s) => s.session_id !== targetSessionId));
    if (targetSessionId === sessionId) {
      handleNewChat();
    }
  };

  useEffect(() => {
    const init = async () => {
      if (!getStoredToken()) {
        setBooting(false);
        return;
      }
      try {
        const profile = await api.getProfile();
        setUser(profile);
        await hydrateUserData();
      } catch {
        setStoredToken(null);
      } finally {
        setBooting(false);
      }
    };
    void init();
  }, []);

  // Subscribe to SSE live order updates for the active in-progress order (G3).
  useEffect(() => {
    sseRef.current?.close();
    if (!activeOrder || ["DELIVERED", "CANCELLED"].includes(activeOrder.status)) {
      return;
    }
    const es = api.openOrderStream(activeOrder.order_id);
    sseRef.current = es;
    es.onmessage = (e) => {
      try {
        const payload = JSON.parse(e.data) as {
          type: string;
          order?: OrderData;
          order_id?: string;
          status?: string;
          note?: string;
          timestamp?: string;
        };
        if (payload.type === "snapshot" && payload.order) {
          setActiveOrder(payload.order);
        } else if (payload.type === "status_update" && payload.status) {
          setActiveOrder((prev) =>
            prev && prev.order_id === payload.order_id
              ? {
                  ...prev,
                  status: payload.status!,
                  timeline: [
                    ...prev.timeline,
                    {
                      status: payload.status!,
                      note: payload.note || "",
                      timestamp: payload.timestamp || new Date().toISOString(),
                    },
                  ],
                }
              : prev
          );
          setOrders((prev) =>
            prev.map((o) =>
              o.order_id === payload.order_id ? { ...o, status: payload.status! } : o
            )
          );
        }
      } catch {
        // ignore keepalive
      }
    };
    return () => {
      es.close();
    };
  }, [activeOrder?.order_id, activeOrder?.status]);

  const handleAuthenticated = async (u: UserProfile) => {
    setUser(u);
    await hydrateUserData();
  };

  const handleLogout = async () => {
    sseRef.current?.close();
    try {
      await api.logout();
    } catch {
      // ignore
    }
    sessionStorage.setItem("twiggy_clerk_logged_out", "1");
    setStoredToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setActiveOrder(null);
    setMessages([]);
    setChatSessions([]);
    setSessionId(makeSessionId());
  };

  const handleOrderPlaced = (order: OrderData) => {
    setActiveOrder(order);
    setOrders((prev) => [order, ...prev.filter((o) => o.order_id !== order.order_id)]);
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-canvas text-stone-500 text-sm">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="relative">
        <button
          type="button"
          onClick={() => setDarkMode((d) => !d)}
          title={darkMode ? "Switch to light theme" : "Switch to dark theme"}
          className="fixed top-4 right-4 z-50 p-2 rounded-xl border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 shadow-sm transition"
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
        <AuthScreen onAuthenticated={(u) => void handleAuthenticated(u)} />
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-canvas overflow-hidden">
      {/* Top Bar */}
      <header className="bg-white border-b border-stone-200 px-4 lg:px-5 py-2.5 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-brand-500 flex items-center justify-center shrink-0 shadow-sm">
            <UtensilsCrossed className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold leading-tight text-stone-900">Twiggy Genie</h1>
            <p className="text-[11px] text-stone-500 truncate hidden sm:block">
              Safe AI Food Ordering over MCP
            </p>
          </div>
        </div>

        {/* Center Nav Tabs */}
        <nav className="hidden sm:flex items-center gap-1 bg-stone-100 p-1 rounded-xl">
          <button
            onClick={() => setTab("chat")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === "chat" ? "bg-white text-stone-900 shadow-sm" : "text-stone-600 hover:text-stone-900"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Genie Chat
          </button>
          <button
            onClick={() => setTab("browse")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === "browse" ? "bg-white text-stone-900 shadow-sm" : "text-stone-600 hover:text-stone-900"
            }`}
          >
            <Store className="w-3.5 h-3.5" />
            Browse Menu
          </button>
          <button
            onClick={() => setTab("orders")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === "orders" ? "bg-white text-stone-900 shadow-sm" : "text-stone-600 hover:text-stone-900"
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            Orders ({orders.length})
          </button>
          <button
            onClick={() => setTab("cart")}
            className={`lg:hidden inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === "cart" ? "bg-white text-stone-900 shadow-sm" : "text-stone-600 hover:text-stone-900"
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            Cart ({cart?.items?.reduce((sum, i) => sum + i.quantity, 0) ?? 0})
          </button>
        </nav>

        {/* Right Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            title="Profile & safety settings"
            className="hidden md:inline-flex items-center gap-2 px-2.5 py-1 rounded-xl border border-stone-200 bg-stone-50 hover:border-brand-500 transition text-left"
          >
            <span className="w-6 h-6 rounded-full bg-brand-500 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
              {(user.name || user.email || "U")[0].toUpperCase()}
            </span>
            <div className="leading-tight">
              <div className="text-[11px] font-semibold text-stone-800 max-w-[120px] truncate">
                {user.city}
              </div>
              <div className="flex items-center gap-1 text-[10px]">
                <span className="uppercase font-bold text-emerald-700">{user.diet}</span>
                {user.allergens.length > 0 && (
                  <span className="text-rose-600 font-medium truncate max-w-[110px]">
                    • No {user.allergens.join(", ")}
                  </span>
                )}
              </div>
            </div>
            <Settings className="w-3.5 h-3.5 text-stone-400 shrink-0 ml-0.5" />
          </button>
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            title={darkMode ? "Switch to light theme" : "Switch to dark theme"}
            className="p-2 rounded-lg border border-stone-200 bg-white text-stone-600 hover:bg-stone-50 transition"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            title="Profile & safety settings"
            className="md:hidden p-2 rounded-lg border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 transition"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleLogout}
            className="p-2 rounded-lg border border-stone-200 bg-white text-stone-500 hover:text-rose-600 hover:bg-rose-50 transition"
            title="Log out"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main 3-Column AI Studio Workspace */}
      <main className="flex-1 overflow-hidden p-2 sm:p-2.5 w-full flex gap-2.5 sm:gap-3 min-h-0">
        {/* Left Navigation & History Rail (xl+) */}
        <aside className="hidden xl:flex w-[270px] 2xl:w-[300px] shrink-0 flex-col bg-white rounded-2xl border border-stone-200 overflow-hidden">
          <div className="p-3 border-b border-stone-100">
            <button
              type="button"
              onClick={() => {
                setTab("chat");
                handleNewChat();
              }}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold transition shadow-sm"
            >
              <Plus className="w-4 h-4" />
              New Chat
            </button>
          </div>

          <div className="flex-1 overflow-y-auto scrollbar-thin p-2.5 space-y-1">
            <div className="px-2 py-1 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                Recent Chats
              </span>
              <span className="text-[10px] text-stone-400">{chatSessions.length}</span>
            </div>

            {chatSessions.length === 0 ? (
              <p className="text-[11px] text-stone-500 px-2 py-4 text-center">
                Your past conversations will appear here.
              </p>
            ) : (
              chatSessions.map((s) => {
                const active = tab === "chat" && s.session_id === sessionId;
                return (
                  <div
                    key={s.session_id}
                    className={`group flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl border transition ${
                      active
                        ? "border-brand-500 bg-brand-50"
                        : "border-transparent hover:bg-stone-50 hover:border-stone-200"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setTab("chat");
                        void handleSelectSession(s.session_id);
                      }}
                      className="flex-1 text-left min-w-0"
                    >
                      <div
                        className={`text-xs font-medium truncate ${
                          active ? "text-brand-700 font-semibold" : "text-stone-800"
                        }`}
                      >
                        {s.title}
                      </div>
                      <div className="text-[10px] text-stone-500 mt-0.5">
                        {s.message_count} msgs • {new Date(s.updated_at).toLocaleDateString()}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSession(s.session_id)}
                      title="Delete conversation"
                      className="p-1 rounded-lg text-stone-400 opacity-70 group-hover:opacity-100 hover:text-rose-600 hover:bg-rose-50 shrink-0 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Bottom Pinned Safety Shield Card */}
          <div className="p-3 border-t border-stone-100 bg-stone-50/70">
            <div className="flex items-center justify-between mb-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-stone-800">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                Safety Shield
              </span>
              <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700">
                {user.diet}
              </span>
            </div>
            <div className="space-y-1 text-[11px] text-stone-600">
              <div className="flex justify-between gap-2">
                <span className="text-stone-500">Allergens</span>
                <span className="font-medium text-rose-600 truncate">
                  {user.allergens.length > 0 ? user.allergens.join(", ") : "None set"}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-stone-500">Budget</span>
                <span className="font-medium text-stone-800">₹{user.default_budget}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-stone-500">Order Lock</span>
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <Lock className="w-3 h-3" /> ON
                </span>
              </div>
            </div>
          </div>
        </aside>

        {/* Center Main Workspace */}
        <section className="flex-1 h-full min-h-0 min-w-0">
          {tab === "chat" && (
            <ChatPanel
              user={user}
              sessionId={sessionId}
              sessions={chatSessions}
              messages={messages}
              setMessages={setMessages}
              suggestions={suggestions}
              onNewChat={handleNewChat}
              onSelectSession={(id) => void handleSelectSession(id)}
              onDeleteSession={(id) => void handleDeleteSession(id)}
              onTurnCompleted={() => void refreshSessions()}
              onCartUpdated={setCart}
              onOrderPlaced={handleOrderPlaced}
            />
          )}
          {tab === "browse" && (
            <BrowsePanel userCity={user.city} onCartUpdated={setCart} />
          )}
          {tab === "orders" && (
            <div className="h-full bg-white rounded-2xl border border-stone-200 p-4 overflow-y-auto scrollbar-thin">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-bold text-stone-900">Order History</h2>
                {orders.length > 0 && (
                  <span className="text-[11px] text-stone-500">{orders.length} total</span>
                )}
              </div>
              {orderNotice && (
                <div
                  className={`mb-3 px-3 py-2 rounded-lg text-xs border ${
                    orderNotice.ok
                      ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                      : "bg-rose-50 border-rose-200 text-rose-800"
                  }`}
                >
                  {orderNotice.text}
                </div>
              )}
              {orders.length === 0 ? (
                <p className="text-xs text-stone-500 py-10 text-center">No orders yet.</p>
              ) : (
                <div className="space-y-3">
                  {orders.map((o) => (
                    <div
                      key={o.order_id}
                      onClick={() => setActiveOrder(o)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") setActiveOrder(o);
                      }}
                      className={`w-full text-left p-3.5 rounded-xl border transition cursor-pointer ${
                        activeOrder?.order_id === o.order_id
                          ? "border-brand-500 bg-brand-50/30"
                          : "border-stone-200 hover:border-stone-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-stone-900">{o.restaurant_name}</span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-stone-100 text-stone-700">
                          {o.status}
                        </span>
                      </div>
                      <p className="text-xs text-stone-500 mt-1">
                        {o.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}
                      </p>
                      <div className="flex items-center justify-between gap-2 mt-2.5">
                        <p className="text-xs font-semibold text-stone-800">
                          ₹{o.total_inr} • {o.order_id}
                        </p>
                        <button
                          type="button"
                          disabled={reorderingId === o.order_id}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleReorder(o);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-stone-200 bg-stone-50 hover:border-brand-500 hover:text-brand-600 text-[11px] font-semibold text-stone-700 transition disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          {reorderingId === o.order_id ? "Adding..." : "Order again"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {tab === "cart" && (
            <div className="h-full min-h-0">
              <CartAndTracker
                cart={cart}
                activeOrder={activeOrder}
                onCartUpdated={setCart}
                onOrderPlaced={handleOrderPlaced}
                onOrderUpdated={(updated) => {
                  setActiveOrder(updated);
                  setOrders((prev) =>
                    prev.map((o) => (o.order_id === updated.order_id ? updated : o))
                  );
                }}
                onBrowseMenu={() => setTab("browse")}
                onViewOrders={() => setTab("orders")}
              />
            </div>
          )}
        </section>

        {/* Right Live Cart / Order / Safety Rail */}
        <aside className="hidden lg:block w-[320px] xl:w-[350px] 2xl:w-[380px] shrink-0 h-full min-h-0">
          <CartAndTracker
            cart={cart}
            activeOrder={activeOrder}
            onCartUpdated={setCart}
            onOrderPlaced={handleOrderPlaced}
            onOrderUpdated={(updated) => {
              setActiveOrder(updated);
              setOrders((prev) =>
                prev.map((o) => (o.order_id === updated.order_id ? updated : o))
              );
            }}
            onBrowseMenu={() => setTab("browse")}
            onViewOrders={() => setTab("orders")}
          />
        </aside>
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="sm:hidden flex items-center justify-around bg-white border-t border-stone-200 py-1.5 shrink-0">
        <button
          onClick={() => setTab("chat")}
          className={`flex flex-col items-center gap-0.5 px-3 py-1 text-[10px] font-semibold ${
            tab === "chat" ? "text-brand-600" : "text-stone-500"
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          Chat
        </button>
        <button
          onClick={() => setTab("browse")}
          className={`flex flex-col items-center gap-0.5 px-3 py-1 text-[10px] font-semibold ${
            tab === "browse" ? "text-brand-600" : "text-stone-500"
          }`}
        >
          <Store className="w-4 h-4" />
          Browse
        </button>
        <button
          onClick={() => setTab("orders")}
          className={`flex flex-col items-center gap-0.5 px-3 py-1 text-[10px] font-semibold ${
            tab === "orders" ? "text-brand-600" : "text-stone-500"
          }`}
        >
          <Package className="w-4 h-4" />
          Orders ({orders.length})
        </button>
        <button
          onClick={() => setTab("cart")}
          className={`flex flex-col items-center gap-0.5 px-3 py-1 text-[10px] font-semibold ${
            tab === "cart" ? "text-brand-600" : "text-stone-500"
          }`}
        >
          <ShoppingBag className="w-4 h-4" />
          Cart ({cart?.items?.reduce((sum, i) => sum + i.quantity, 0) ?? 0})
        </button>
      </nav>

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={async (updated) => {
            setUser(updated);
            setSuggestions(await api.getSuggestions());
          }}
          onDeleted={() => {
            setShowProfile(false);
            void handleLogout();
          }}
        />
      )}
    </div>
  );
}
export default App;
