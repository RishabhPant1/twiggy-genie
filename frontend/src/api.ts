import type {
  CartData,
  ChatSessionSummary,
  Dish,
  OrderData,
  OrderPreview,
  Restaurant,
  SuggestionsData,
  ToolTraceEntry,
  UserProfile,
} from "./types";

const BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
const TOKEN_KEY = "twiggy_genie_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (typeof data.detail === "string") msg = data.detail;
      else if (data.detail?.message) msg = data.detail.message;
    } catch {
      // ignore parse errors
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () =>
    apiFetch<{ status: string; llm: { active_fallback_order: string[] } }>("/api/health"),

  signup: (payload: {
    email: string;
    password: string;
    name: string;
    city: string;
    address: string;
    diet: string;
    allergens: string[];
    default_budget: number;
  }) => apiFetch<{ token: string; user: UserProfile }>("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(payload),
  }),

  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  logout: () => apiFetch<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  authConfig: () =>
    apiFetch<{
      clerk_enabled: boolean;
      smtp_otp_enabled: boolean;
      password_reset_enabled?: boolean;
      smtp_from_email: string | null;
      direct_signup_enabled: boolean;
      demo_login_enabled: boolean;
    }>("/api/auth/config"),

  forgotPassword: (email: string) =>
    apiFetch<{ sent: boolean; from_email: string; message: string }>(
      "/api/auth/forgot-password",
      {
        method: "POST",
        body: JSON.stringify({ email }),
      }
    ),

  verifyResetOtp: (email: string, code: string) =>
    apiFetch<{ verified: boolean; reset_token: string }>(
      "/api/auth/verify-reset-otp",
      {
        method: "POST",
        body: JSON.stringify({ email, code }),
      }
    ),

  resetPassword: (
    email: string,
    resetToken: string,
    newPassword: string,
    confirmPassword: string
  ) =>
    apiFetch<{ ok: boolean; message: string }>("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({
        email,
        reset_token: resetToken,
        new_password: newPassword,
        confirm_password: confirmPassword,
      }),
    }),

  requestSignupOtp: (payload: {
    email: string;
    password: string;
    name: string;
    city: string;
    address: string;
    diet: string;
    allergens: string[];
    default_budget: number;
  }) =>
    apiFetch<{
      sent: boolean;
      email: string;
      from_email: string;
      expires_in_seconds: number;
    }>("/api/auth/signup/request-otp", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  verifySignupOtp: (email: string, code: string) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/signup/verify-otp", {
      method: "POST",
      body: JSON.stringify({ email, code }),
    }),

  validateEmail: (email: string) =>
    apiFetch<{ valid: boolean; email: string }>("/api/auth/validate-email", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  clerkExchange: (sessionToken: string) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/clerk", {
      method: "POST",
      body: JSON.stringify({ session_token: sessionToken }),
    }),

  getProfile: () => apiFetch<UserProfile>("/api/profile"),

  updateProfile: (payload: Partial<UserProfile>) =>
    apiFetch<UserProfile>("/api/profile", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteProfile: () =>
    apiFetch<{ ok: boolean; message: string }>("/api/profile", {
      method: "DELETE",
    }),

  getRestaurants: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return apiFetch<{ restaurants: Restaurant[]; count: number }>(`/api/restaurants?${qs}`);
  },

  getMenu: (restaurantId: string) =>
    apiFetch<{ restaurant: Restaurant; dishes: Dish[] }>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu`
    ),

  getCart: () => apiFetch<CartData>("/api/cart"),

  addToCart: (dishId: string, quantity = 1, replaceRestaurant = false) =>
    apiFetch<CartData>(`/api/cart/items?replace_restaurant=${replaceRestaurant}`, {
      method: "POST",
      body: JSON.stringify({ dish_id: dishId, quantity }),
    }),

  updateCartItem: (dishId: string, quantity: number) =>
    apiFetch<CartData>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity }),
    }),

  clearCart: () => apiFetch<CartData>("/api/cart", { method: "DELETE" }),

  previewOrder: () => apiFetch<OrderPreview>("/api/orders/preview", { method: "POST" }),

  placeOrder: (confirmationId: string, confirmHighValue = false) =>
    apiFetch<OrderData>("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        confirmation_id: confirmationId,
        confirm_high_value: confirmHighValue,
      }),
    }),

  listOrders: () => apiFetch<{ orders: OrderData[] }>("/api/orders"),

  cancelOrder: (orderId: string, reason = "Cancelled from web UI") =>
    apiFetch<OrderData>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  getSuggestions: () => apiFetch<SuggestionsData>("/api/suggestions"),

  listChatSessions: () =>
    apiFetch<{ sessions: ChatSessionSummary[] }>("/api/chat/sessions"),

  getChatHistory: (sessionId = "default") =>
    apiFetch<{
      messages: {
        id: number;
        role: "user" | "assistant";
        content: string;
        meta?: { tool_trace?: ToolTraceEntry[]; metrics?: { latency_ms: number; tool_calls: number; providers_used?: string[] } };
      }[];
    }>(`/api/chat/history?session_id=${encodeURIComponent(sessionId)}`),

  clearChatHistory: (sessionId = "default") =>
    apiFetch<{ ok: boolean }>(
      `/api/chat/history?session_id=${encodeURIComponent(sessionId)}`,
      { method: "DELETE" }
    ),

  synthesizeVoice: async (text: string, languageCode?: string): Promise<Blob> => {
    const token = getStoredToken();
    const res = await fetch(`${BASE}/api/voice/tts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ text, language_code: languageCode || null }),
    });
    if (!res.ok) {
      throw new Error(`TTS failed (${res.status})`);
    }
    return res.blob();
  },

  openOrderStream: (orderId: string) => {
    const token = getStoredToken() || "";
    return new EventSource(`${BASE}/api/orders/${encodeURIComponent(orderId)}/stream?token=${encodeURIComponent(token)}`);
  },

  streamChat: async (
    message: string,
    sessionId: string,
    onEvent: (event: Record<string, unknown>) => void
  ): Promise<void> => {
    const token = getStoredToken();
    const res = await fetch(`${BASE}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ message, session_id: sessionId }),
    });
    if (!res.ok || !res.body) {
      throw new Error(`Chat failed (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() || "";
      for (const part of parts) {
        for (const line of part.split("\n")) {
          if (line.startsWith("data: ")) {
            try {
              onEvent(JSON.parse(line.slice(6)) as Record<string, unknown>);
            } catch {
              // ignore keepalive/malformed lines
            }
          }
        }
      }
    }
  },
};
