from __future__ import annotations

import re

# Unicode script ranges -> (provider, Sarvam/BCP-47 language code)
_INDIC_SCRIPTS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"[\u0900-\u097F]"), "hi-IN"),  # Devanagari (Hindi / Marathi)
    (re.compile(r"[\u0980-\u09FF]"), "bn-IN"),  # Bengali / Assamese
    (re.compile(r"[\u0A00-\u0A7F]"), "pa-IN"),  # Gurmukhi (Punjabi)
    (re.compile(r"[\u0A80-\u0AFF]"), "gu-IN"),  # Gujarati
    (re.compile(r"[\u0B00-\u0B7F]"), "od-IN"),  # Odia
    (re.compile(r"[\u0B80-\u0BFF]"), "ta-IN"),  # Tamil
    (re.compile(r"[\u0C00-\u0C7F]"), "te-IN"),  # Telugu
    (re.compile(r"[\u0C80-\u0CFF]"), "kn-IN"),  # Kannada
    (re.compile(r"[\u0D00-\u0D7F]"), "ml-IN"),  # Malayalam
]

_HINGLISH_RE = re.compile(
    r"\b("
    r"aap|aapke|aapka|aapki|kya|kyun|kyu|nahi|nai|naa|hai|hain|hoon|hu|tha|thi|"
    r"kar|karo|kardo|karna|karein|batao|bata|bataye|chahiye|chahie|chiye|"
    r"yeh|ye|woh|vo|mein|bhi|bilkul|rupaye|dijiye|kijiye|"
    r"namaste|shukriya|dhanyavaad|thik|theek|accha|achha|achhe|acche|bhai|yaar|"
    r"khana|khila|mangwa|mangwao|mangwana|order\s+kar|under\s+\d+\s+mein|"
    r"thoda|kam|zyada|jada|teekha|meetha|jaldi|abhi|mujhe|tumhe|hm|hum|koi|kuch|"
    r"ek|mera|meri|mere|tera|teri|tumhara|bhej|laga|dedo|rakh|hata|hatao|badal|badlo|"
    r"wala|wali|wale|vala|vali|vale|badiya|bdhiya|mast|sasta|mehnga|kahan|kaha"
    r")\b",
    re.I,
)

# Foreign scripts routed to browser SpeechSynthesis (saves Sarvam credits).
_FOREIGN_SCRIPTS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"[\u3040-\u30FF]"), "ja-JP"),  # Japanese Hiragana/Katakana
    (re.compile(r"[\uAC00-\uD7AF]"), "ko-KR"),  # Korean Hangul
    (re.compile(r"[\u4E00-\u9FFF]"), "zh-CN"),  # Chinese Han
    (re.compile(r"[\u0600-\u06FF]"), "ar-SA"),  # Arabic / Urdu
    (re.compile(r"[\u0400-\u04FF]"), "ru-RU"),  # Cyrillic (Russian)
    (re.compile(r"[\u0E00-\u0E7F]"), "th-TH"),  # Thai
    (re.compile(r"[\u0370-\u03FF]"), "el-GR"),  # Greek
]

# Common Latin-script foreign language hints for accurate browser SpeechSynthesis accent.
_FOREIGN_LATIN_HINTS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"[¿¡ñáéíóúü]|\b(hola|quiero|comida|gracias|por\s+favor|picante|sin|presupuesto)\b", re.I), "es-ES"),
    (re.compile(r"[çœæàâêèëîïôùû]|\b(bonjour|merci|je\s+veux|nourriture|épicé|sans|commander)\b", re.I), "fr-FR"),
    (re.compile(r"[ßäöü]|\b(hallo|bitte|danke|ich\s+möchte|essen|ohne|scharf|bestellen)\b", re.I), "de-DE"),
    (re.compile(r"\b(ciao|vorrei|cibo|grazie|senza|piccante|ordinare)\b", re.I), "it-IT"),
    (re.compile(r"\b(olá|obrigado|quero|comida|sem|picante|pedir)\b", re.I), "pt-BR"),
]

# Quick Marathi keyword check when text is Devanagari (distinguishes mr-IN from hi-IN).
_MARATHI_RE = re.compile(r"(आहे|नाही|माझ्यासाठी|मला|पाहिजे|कृपया|ऑर्डर\s+करा|जेवण|तिखट)")


def detect_language_route(text: str) -> tuple[str, str]:
    """Return (tts_provider, bcp47_lang_code).

    - Indian languages (native Indic scripts & Roman Hinglish) -> ("sarvam", "<lang>-IN")
    - English & foreign languages -> ("browser", "<bcp47>") to save Sarvam credits.
    """
    sample = (text or "").strip()
    if not sample:
        return "browser", "en-IN"

    for pat, code in _INDIC_SCRIPTS:
        if pat.search(sample):
            if code == "hi-IN" and _MARATHI_RE.search(sample):
                return "sarvam", "mr-IN"
            return "sarvam", code

    for pat, code in _FOREIGN_SCRIPTS:
        if pat.search(sample):
            return "browser", code

    if _HINGLISH_RE.search(sample):
        return "sarvam", "hi-IN"

    for pat, code in _FOREIGN_LATIN_HINTS:
        if pat.search(sample):
            return "browser", code

    return "browser", "en-IN"
