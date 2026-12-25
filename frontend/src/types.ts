export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  default_budget: number;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  untrusted_content_sanitized?: boolean;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  eta_minutes: number;
  safe_dish_count?: number;
  min_safe_price?: number | null;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface CartItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price_inr: number;
  line_total_inr: number;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
}

export interface CartData {
  empty: boolean;
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
    distance_km: number;
  } | null;
  items: CartItem[];
  item_count?: number;
  subtotal_inr: number;
  delivery_fee_inr: number;
  total_inr: number;
  eta_minutes: number | null;
  default_budget_inr: number;
  exceeds_default_budget: boolean;
  requires_high_value_confirm: boolean;
  delivery_address: string;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  ttl_seconds: number;
  cart: CartData;
  requires_high_value_confirm: boolean;
  warnings: string[];
}

export interface OrderTimelineEvent {
  status: string;
  note: string;
  timestamp: string;
}

export interface OrderData {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: string;
  subtotal_inr: number;
  delivery_fee_inr: number;
  total_inr: number;
  eta_minutes: number;
  delivery_address: string;
  created_at: string;
  updated_at: string;
  items: {
    dish_id: string;
    name: string;
    quantity: number;
    unit_price_inr: number;
    line_total_inr: number;
  }[];
  timeline: OrderTimelineEvent[];
}

export interface ToolTraceEntry {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  error?: { code?: string; message?: string } | null;
}

export interface ChatMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTrace?: ToolTraceEntry[];
  metrics?: {
    latency_ms: number;
    tool_calls: number;
    providers_used?: string[];
  };
}

export interface ChatSessionSummary {
  session_id: string;
  title: string;
  message_count: number;
  updated_at: string;
}

export interface SuggestionsData {
  usuals: {
    restaurant_id: string;
    restaurant_name: string;
    dish_id: string;
    dish_name: string;
    times_ordered: number;
  }[];
  time_of_day: {
    time_slot: string;
    hour_ist: number;
    suggested_prompt: string;
    restaurants: Restaurant[];
  };
}

export const ALL_ALLERGENS = [
  "peanut",
  "tree_nut",
  "gluten",
  "soy",
  "dairy",
  "egg",
  "shellfish",
] as const;

export const ALL_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;
