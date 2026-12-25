import { useEffect, useRef, useState } from "react";
import {
  LogOut,
  MessageSquare,
  Moon,
  Package,
  Settings,
  Store,
  Sun,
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

type Tab = "chat" | "browse" | "orders";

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
  const sseRef = useRef<EventSource | null>(null);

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
      <header className="bg-white border-b border-stone-200 px-4 py-2.5 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-brand-500 flex items-center justify-center shrink-0">
            <UtensilsCrossed className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold leading-tight text-stone-900">Twiggy Genie</h1>
            <div className="flex items-center gap-1.5 text-[11px] text-stone-500 truncate">
              <span>{user.city}</span>
              <span>•</span>
              <span className="uppercase font-medium text-emerald-700">{user.diet}</span>
              {user.allergens.length > 0 && (
                <>
                  <span>•</span>
                  <span className="text-rose-600 font-medium truncate">
                    No {user.allergens.join(", ")}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Center Nav Tabs */}
        <nav className="hidden sm:flex items-center gap-1 bg-stone-100 p-1 rounded-xl">
          <button
            onClick={() => setTab("chat")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === "chat" ? "bg-white text-stone-900 shadow-sm" : "text-stone-600"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Genie Chat
          </button>
          <button
            onClick={() => setTab("browse")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === "browse" ? "bg-white text-stone-900 shadow-sm" : "text-stone-600"
            }`}
          >
            <Store className="w-3.5 h-3.5" />
            Browse Menu
          </button>
          <button
            onClick={() => setTab("orders")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === "orders" ? "bg-white text-stone-900 shadow-sm" : "text-stone-600"
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            Orders ({orders.length})
          </button>
        </nav>

        {/* Right Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            title={darkMode ? "Switch to light theme" : "Switch to dark theme"}
            className="p-1.5 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-50 transition"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 text-xs font-medium hover:bg-stone-50"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Profile</span>
          </button>
          <button
            onClick={handleLogout}
            className="p-1.5 rounded-lg border border-stone-200 text-stone-500 hover:text-rose-600 hover:bg-rose-50"
            title="Log out"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <main className="flex-1 overflow-hidden p-3 sm:p-4 max-w-7xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 h-full min-h-0">
          {tab === "chat" && (
            <ChatPanel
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
              <h2 className="text-sm font-bold text-stone-900 mb-3">Order History</h2>
              {orders.length === 0 ? (
                <p className="text-xs text-stone-500 py-10 text-center">No orders yet.</p>
              ) : (
                <div className="space-y-3">
                  {orders.map((o) => (
                    <button
                      key={o.order_id}
                      onClick={() => setActiveOrder(o)}
                      className={`w-full text-left p-3.5 rounded-xl border transition ${
                        activeOrder?.order_id === o.order_id
                          ? "border-brand-500 bg-brand-50/30"
                          : "border-stone-200 hover:border-stone-300"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-stone-900">{o.restaurant_name}</span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-stone-100 text-stone-700">
                          {o.status}
                        </span>
                      </div>
                      <p className="text-xs text-stone-500 mt-1">
                        {o.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}
                      </p>
                      <p className="text-xs font-semibold text-stone-800 mt-1.5">
                        ₹{o.total_inr} • {o.order_id}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <aside className="lg:col-span-4 h-full min-h-0">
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
          />
        </aside>
      </main>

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
