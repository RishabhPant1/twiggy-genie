import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  History,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  SquarePen,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  CartData,
  ChatMsg,
  ChatSessionSummary,
  OrderData,
  SuggestionsData,
  ToolTraceEntry,
} from "../types";

interface Props {
  sessionId: string;
  sessions: ChatSessionSummary[];
  messages: ChatMsg[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMsg[]>>;
  suggestions: SuggestionsData | null;
  onNewChat: () => void;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onTurnCompleted: () => void;
  onCartUpdated: (cart: CartData) => void;
  onOrderPlaced: (order: OrderData) => void;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function ChatPanel({
  sessionId,
  sessions,
  messages,
  setMessages,
  suggestions,
  onNewChat,
  onSelectSession,
  onDeleteSession,
  onTurnCompleted,
  onCartUpdated,
  onOrderPlaced,
}: Props) {
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [statusLabel, setStatusLabel] = useState("Thinking...");
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<SpeechRecognitionInstance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const ttsRunIdRef = useRef(0);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, streaming]);

  const toSpokenText = (raw: string): string => {
    return raw
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // [label](url) -> label
      .replace(/```[\s\S]*?```/g, "")          // fenced code blocks
      .replace(/`([^`]*)`/g, "$1")             // inline code backticks
      .replace(/\*{1,3}([^*]+)\*{1,3}/g, "$1") // **bold** / *italic*
      .replace(/_{1,3}([^_]+)_{1,3}/g, "$1")   // __bold__ / _italic_
      .replace(/[*_`#~>|]+/g, " ")             // any stray markdown symbols
      .replace(/^\s*[-•]\s+/gm, "")            // list bullet markers
      .replace(/₹\s*/g, "rupees ")             // natural INR pronunciation
      .replace(/\s{2,}/g, " ")
      .trim();
  };

  const stopSpeaking = () => {
    ttsRunIdRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  };

  useEffect(() => {
    if (!speakReplies) stopSpeaking();
  }, [speakReplies]);

  const splitTtsChunks = (clean: string): string[] => {
    const sentences = clean.match(/[^.!?]+[.!?]*/g) || [clean];
    const chunks: string[] = [];
    for (const s of sentences) {
      const part = s.trim();
      if (!part) continue;
      if (chunks.length === 0) {
        // Keep chunk 1 short (~130 chars) so Sarvam returns audio almost instantaneously.
        chunks.push(part.slice(0, 140));
      } else if (chunks.length === 1) {
        chunks.push(part.slice(0, 190));
      } else {
        break;
      }
    }
    return chunks.length ? chunks : [clean.slice(0, 140)];
  };

  const speakBrowserFallback = (clean: string, lang = "en-IN") => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = lang;
    window.speechSynthesis.speak(utter);
  };

  const playBlob = (blob: Blob, runId: number): Promise<void> =>
    new Promise((resolve, reject) => {
      if (ttsRunIdRef.current !== runId) {
        resolve();
        return;
      }
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      const cleanup = () => {
        URL.revokeObjectURL(url);
        if (audioUrlRef.current === url) audioUrlRef.current = null;
        if (audioRef.current === audio) audioRef.current = null;
      };
      audio.onended = () => {
        cleanup();
        resolve();
      };
      audio.onerror = () => {
        cleanup();
        reject(new Error("Audio playback error"));
      };
      void audio.play().catch((err) => {
        cleanup();
        reject(err);
      });
    });

  const speak = (text: string, route: "sarvam" | "browser" = "browser", lang = "en-IN") => {
    if (!speakReplies) return;
    stopSpeaking();
    const runId = ttsRunIdRef.current;
    const clean = toSpokenText(text).slice(0, 330);
    if (!clean) return;

    // English & foreign languages -> Browser SpeechSynthesis directly (saves 100% of Sarvam credits!).
    if (route !== "sarvam") {
      speakBrowserFallback(clean, lang);
      return;
    }

    // Indian languages & Hinglish -> Pipelined Sarvam AI bulbul:v4-flash (with browser fallback).
    const chunks = splitTtsChunks(clean);
    const promises = chunks.map((chunk) => api.synthesizeVoice(chunk, lang));

    void (async () => {
      let playedChunks = 0;
      try {
        for (const p of promises) {
          const blob = await p;
          if (ttsRunIdRef.current !== runId) return;
          await playBlob(blob, runId);
          playedChunks += 1;
        }
      } catch (err) {
        console.warn("[TTS] Sarvam playback failed:", err);
        if (ttsRunIdRef.current === runId && playedChunks === 0) {
          speakBrowserFallback(clean, lang);
        }
      }
    })();
  };

  const toggleVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      alert("Voice input is not supported in this browser. Try Chrome or Edge.");
      return;
    }
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript || "";
      if (transcript) setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || streaming) return;
    setInput("");
    setStatusLabel("Thinking...");
    setStreaming(true);

    const userMsg: ChatMsg = { id: `u_${Date.now()}`, role: "user", content: text };
    const assistantId = `a_${Date.now()}`;
    const assistantMsg: ChatMsg = {
      id: assistantId,
      role: "assistant",
      content: "",
      toolTrace: [],
    };
    setMessages((prev) => [...prev, userMsg, assistantMsg]);

    try {
      await api.streamChat(text, sessionId, (ev) => {
        const type = ev.type as string;
        if (type === "tool_call") {
          const toolLabels: Record<string, string> = {
            search_restaurants: "Searching restaurants...",
            get_menu: "Checking safe menu items...",
            add_to_cart: "Updating your cart...",
            view_cart: "Checking your cart...",
            preview_order: "Preparing order preview...",
            place_order: "Placing your order...",
            track_order: "Checking order status...",
            cancel_order: "Cancelling order...",
          };
          setStatusLabel(toolLabels[String(ev.name || "")] || "Working...");
        } else if (type === "tool_result") {
          const entry: ToolTraceEntry = {
            name: String(ev.name || ""),
            args: {},
            ok: Boolean(ev.ok),
            summary: String(ev.summary || ""),
            error: (ev.error as { code?: string; message?: string } | null) || null,
          };
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, toolTrace: [...(m.toolTrace || []), entry] }
                : m
            )
          );
        } else if (type === "delta") {
          const chunk = String(ev.text || "");
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + chunk } : m))
          );
        } else if (type === "cart_updated" && ev.cart) {
          onCartUpdated(ev.cart as CartData);
        } else if (type === "order_placed" && ev.order) {
          onOrderPlaced(ev.order as OrderData);
        } else if (type === "done") {
          const reply = String(ev.reply || "");
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    content: reply,
                    toolTrace: (ev.tool_trace as ToolTraceEntry[]) || m.toolTrace,
                    metrics: ev.metrics as ChatMsg["metrics"],
                  }
                : m
            )
          );
          const route = (ev.tts_route === "sarvam" ? "sarvam" : "browser") as "sarvam" | "browser";
          const lang = String(ev.tts_lang || "en-IN");
          speak(reply, route, lang);
          onTurnCompleted();
        } else if (type === "error") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, content: `⚠️ ${String(ev.message || "Error contacting Genie")}` }
                : m
            )
          );
        }
      });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                content: `⚠️ ${err instanceof Error ? err.message : "Connection failed"}`,
              }
            : m
        )
      );
    } finally {
      setStreaming(false);
    }
  };

  const handleReset = () => {
    stopSpeaking();
    onNewChat();
    setShowHistory(false);
  };

  const toggleTrace = (id: string) =>
    setExpandedTraces((prev) => ({ ...prev, [id]: !prev[id] }));

  const quickChips: string[] = [];
  if (suggestions?.usuals?.length) {
    const u = suggestions.usuals[0];
    quickChips.push(`Order my usual ${u.dish_name} from ${u.restaurant_name}`);
  }
  if (suggestions?.time_of_day?.suggested_prompt) {
    quickChips.push(suggestions.time_of_day.suggested_prompt);
  }
  quickChips.push("Order something spicy under ₹300 in 30 mins");
  quickChips.push("Kuch tasty veg dinner batao under ₹350");

  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const showConfirmButtons =
    !streaming &&
    lastAssistant &&
    /confirm|confirmation_id|place this order|₹\d+.*proceed|order preview/i.test(
      lastAssistant.content
    );

  return (
    <div className="h-full flex flex-col bg-white rounded-2xl border border-stone-200 overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-stone-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-brand-500" />
          <span className="text-sm font-bold text-stone-900">Genie Assistant</span>
          {suggestions?.time_of_day && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 font-medium">
              {suggestions.time_of_day.time_slot} picks
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleReset}
            title="Start a new chat"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-stone-700 hover:border-brand-500 hover:text-brand-600 text-xs font-medium transition"
          >
            <SquarePen className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New chat</span>
          </button>
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            title="View older chats"
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
              showHistory
                ? "border-brand-500 bg-brand-50 text-brand-700"
                : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Chats</span>
            {sessions.length > 0 && (
              <span className="text-[10px] px-1.5 rounded-full bg-stone-100 text-stone-600">
                {sessions.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setSpeakReplies((v) => !v)}
            title={speakReplies ? "Voice replies on" : "Voice replies off"}
            className={`p-1.5 rounded-lg border text-xs transition ${
              speakReplies
                ? "border-brand-500 bg-brand-50 text-brand-700"
                : "border-stone-200 text-stone-500 hover:bg-stone-50"
            }`}
          >
            {speakReplies ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Collapsible Older Chats List */}
      {showHistory && (
        <div className="border-b border-stone-200 bg-stone-50 px-4 py-3 max-h-56 overflow-y-auto scrollbar-thin">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-stone-700">Previous conversations</span>
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="p-0.5 rounded hover:bg-stone-200 text-stone-500"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {sessions.length === 0 ? (
            <p className="text-xs text-stone-500 py-2">No previous chats yet.</p>
          ) : (
            <div className="space-y-1.5">
              {sessions.map((s) => {
                const active = s.session_id === sessionId;
                return (
                  <div
                    key={s.session_id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs transition ${
                      active
                        ? "border-brand-500 bg-brand-50"
                        : "border-stone-200 bg-white hover:border-stone-300"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        stopSpeaking();
                        onSelectSession(s.session_id);
                        setShowHistory(false);
                      }}
                      className="flex-1 text-left min-w-0"
                    >
                      <div className="font-medium text-stone-800 truncate">{s.title}</div>
                      <div className="text-[10px] text-stone-500">
                        {s.message_count} messages •{" "}
                        {new Date(s.updated_at).toLocaleDateString()}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSession(s.session_id)}
                      title="Delete conversation"
                      className="p-1 rounded text-stone-400 hover:text-rose-600 hover:bg-rose-50 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto scrollbar-thin p-4 space-y-4">
        {messages.length === 0 && (
          <div className="py-10 text-center max-w-md mx-auto">
            <div className="w-12 h-12 rounded-2xl bg-brand-50 text-brand-500 flex items-center justify-center mx-auto mb-3">
              <Sparkles className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-stone-900">What are you craving today?</h3>
            <p className="text-xs text-stone-500 mt-1">
              Talk in English or Hinglish, or tap the mic. Every cart change runs through our
              safety-guarded MCP tools and waits for your confirmation before ordering.
            </p>
            <div className="flex flex-wrap justify-center gap-2 mt-5">
              {quickChips.map((chip) => (
                <button
                  key={chip}
                  onClick={() => void sendMessage(chip)}
                  className="text-xs px-3 py-1.5 rounded-full border border-stone-200 bg-stone-50 hover:border-brand-500 hover:bg-brand-50 text-stone-700 transition"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
          >
            {m.role === "assistant" && m.toolTrace && m.toolTrace.length > 0 && (
              <div className="mb-1.5 max-w-[88%]">
                <button
                  onClick={() => toggleTrace(m.id)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-stone-100 hover:bg-stone-200 text-stone-700 transition"
                >
                  <Wrench className="w-3 h-3" />
                  {m.toolTrace.length} MCP tool call{m.toolTrace.length > 1 ? "s" : ""}
                  {expandedTraces[m.id] ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                </button>

                {expandedTraces[m.id] && (
                  <div className="mt-1.5 space-y-1 bg-stone-50 border border-stone-200 rounded-xl p-2.5 text-[11px]">
                    {m.toolTrace.map((t, i) => (
                      <div key={i} className="flex items-start gap-2">
                        {t.ok ? (
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-stone-800">{t.name}</span>
                          <span className="text-stone-600"> — {t.summary}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div
              className={`max-w-[85%] px-4 py-2.5 rounded-2xl text-sm whitespace-pre-wrap leading-relaxed ${
                m.role === "user"
                  ? "bg-brand-500 text-white rounded-br-sm"
                  : "bg-stone-100 text-stone-900 rounded-bl-sm"
              }`}
            >
              {m.content || (streaming ? statusLabel : "")}
            </div>

            {m.metrics && (
              <span className="text-[10px] text-stone-400 mt-1 px-1">
                {(m.metrics.latency_ms / 1000).toFixed(1)}s
              </span>
            )}
          </div>
        ))}

        {showConfirmButtons && (
          <div className="flex gap-2 pt-1">
            <button
              onClick={() => void sendMessage("Yes, confirm and place the order")}
              className="px-3.5 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              Yes, confirm order
            </button>
            <button
              onClick={() => void sendMessage("No, let me change my cart")}
              className="px-3.5 py-1.5 rounded-full bg-white border border-stone-300 text-stone-700 text-xs font-medium hover:bg-stone-50"
            >
              No, make changes
            </button>
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="p-3 border-t border-stone-200 flex items-center gap-2 bg-stone-50/70"
      >
        <button
          type="button"
          onClick={toggleVoice}
          title={listening ? "Stop recording" : "Speak your order (Web Speech API)"}
          className={`p-2.5 rounded-xl border transition shrink-0 ${
            listening
              ? "bg-rose-500 text-white border-rose-500 animate-pulse"
              : "bg-white text-stone-600 border-stone-200 hover:border-brand-500"
          }`}
        >
          {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
        </button>

        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={streaming}
          placeholder="Ask Genie in English or Hinglish... (e.g. 'spicy paneer under ₹300')"
          className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-60"
        />

        <button
          type="submit"
          disabled={streaming || !input.trim()}
          className="p-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white transition disabled:opacity-50 shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
