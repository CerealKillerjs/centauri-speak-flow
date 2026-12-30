// Service worker: performs the translation requests (no CORS limits here).
// Providers: public Google Translate (free, no key) or DeepL (your own API key).

const GOOGLE_URL = "https://translate.googleapis.com/translate_a/single";

const RATE_LIMIT_ERROR =
  "Google is temporarily limiting translations from your connection. " +
  "Try again in a few minutes or add a DeepL API key in the extension settings.";

async function translateWithGoogle(text, target, source = "auto") {
  const params = new URLSearchParams({ client: "gtx", sl: source, tl: target, dt: "t" });
  let resp;
  try {
    resp = await fetch(`${GOOGLE_URL}?${params}`, {
      method: "POST",
      redirect: "manual", // when rate limited, Google redirects to a captcha page
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: new URLSearchParams({ q: text }).toString()
    });
  } catch (e) {
    throw new Error("Could not reach Google Translate");
  }
  if (resp.type === "opaqueredirect" || resp.status === 429) throw new Error(RATE_LIMIT_ERROR);
  if (!resp.ok) throw new Error(`Google Translate returned ${resp.status}`);
  const data = await resp.json();
  const translated = (data[0] || []).map((chunk) => (chunk && chunk[0]) || "").join("");
  return { text: translated, detected: data[2] || null };
}

// Target languages DeepL accepts (Google code -> DeepL code).
const DEEPL_TARGETS = {
  ar: "AR", bg: "BG", cs: "CS", da: "DA", de: "DE", el: "EL", en: "EN-GB", es: "ES", et: "ET",
  fi: "FI", fr: "FR", he: "HE", hu: "HU", id: "ID", it: "IT", ja: "JA", ko: "KO", lt: "LT",
  lv: "LV", no: "NB", nb: "NB", nl: "NL", pl: "PL", pt: "PT-PT", ro: "RO", ru: "RU", sk: "SK",
  sl: "SL", sv: "SV", th: "TH", tr: "TR", uk: "UK", vi: "VI", "zh-cn": "ZH-HANS", "zh-tw": "ZH-HANT", zh: "ZH-HANS"
};

function deeplCode(target) {
  const t = String(target).toLowerCase();
  return DEEPL_TARGETS[t] || DEEPL_TARGETS[t.split("-")[0]] || null;
}

async function translateWithDeepl(text, target, key) {
  const deeplTarget = deeplCode(target);
  if (!deeplTarget) return null; // unsupported language: fall back to Google
  const host = key.trim().endsWith(":fx") ? "https://api-free.deepl.com" : "https://api.deepl.com";
  const resp = await fetch(`${host}/v2/translate`, {
    method: "POST",
    headers: { "Authorization": `DeepL-Auth-Key ${key.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text: [text], target_lang: deeplTarget })
  });
  if (resp.status === 403) throw new Error("The DeepL API key is not valid");
  if (resp.status === 456) throw new Error("Your DeepL quota for this month is used up");
  if (!resp.ok) throw new Error(`DeepL returned ${resp.status}`);
  const data = await resp.json();
  const t = data.translations && data.translations[0];
  return {
    text: t ? t.text : "",
    detected: t && t.detected_source_language ? t.detected_source_language.toLowerCase() : null
  };
}

async function translate(text, target, source) {
  const { provider } = await chrome.storage.sync.get({ provider: "google" });
  const { deeplKey } = await chrome.storage.local.get({ deeplKey: "" });
  if (provider === "deepl" && deeplKey) {
    const result = await translateWithDeepl(text, target, deeplKey);
    if (result) return result;
  }
  return translateWithGoogle(text, target, source);
}

chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
  if (!msg || !msg.type) return false;
  let job;
  if (msg.type === "translate") {
    job = translate(msg.text, msg.target, msg.source || "auto");
  } else if (msg.type === "detect") {
    job = translate(msg.text, "en", "auto").then((r) => ({ detected: r.detected }));
  } else {
    return false;
  }
  job
    .then((r) => respond({ ok: true, ...r }))
    .catch((e) => respond({ ok: false, error: String(e && e.message ? e.message : e) }));
  return true; // async response
});
