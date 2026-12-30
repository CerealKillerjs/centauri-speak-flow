// Service worker: performs the translation requests (no CORS limits here).
// Providers: public Google Translate (free, no key) or DeepL (your own API key).

const GOOGLE_URL = "https://translate.googleapis.com/translate_a/single";
// Batch endpoint: several texts per request, returns [[translation, detectedLanguage], ...].
const GOOGLE_BATCH_URL = "https://translate.googleapis.com/translate_a/t";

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

// Translates several texts in one request. Returns [{ translated, detected }] in the same order.
async function translateManyWithGoogle(texts, target) {
  const body = new URLSearchParams();
  texts.forEach((t) => body.append("q", t));
  let resp;
  try {
    resp = await fetch(`${GOOGLE_BATCH_URL}?${new URLSearchParams({ client: "gtx", sl: "auto", tl: target })}`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: body.toString()
    });
  } catch (e) {
    throw new Error("Could not reach Google Translate");
  }
  if (resp.type === "opaqueredirect" || resp.status === 429) throw new Error(RATE_LIMIT_ERROR);
  if (!resp.ok) throw new Error(`Google Translate returned ${resp.status}`);
  let data = await resp.json();
  if (!Array.isArray(data)) data = [data];
  if (texts.length === 1 && typeof data[0] === "string") data = [data]; // single text: ["text", "fr"]
  return texts.map((_, i) => {
    const item = data[i];
    if (Array.isArray(item)) return { translated: item[0] || "", detected: item[1] || null };
    return { translated: typeof item === "string" ? item : "", detected: null };
  });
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

async function translateManyWithDeepl(texts, target, key) {
  const deeplTarget = deeplCode(target);
  if (!deeplTarget) return null;
  const host = key.trim().endsWith(":fx") ? "https://api-free.deepl.com" : "https://api.deepl.com";
  const resp = await fetch(`${host}/v2/translate`, {
    method: "POST",
    headers: { "Authorization": `DeepL-Auth-Key ${key.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text: texts, target_lang: deeplTarget })
  });
  if (resp.status === 403) throw new Error("The DeepL API key is not valid");
  if (resp.status === 456) throw new Error("Your DeepL quota for this month is used up");
  if (!resp.ok) throw new Error(`DeepL returned ${resp.status}`);
  const data = await resp.json();
  return (data.translations || []).map((t) => ({
    translated: t.text || "",
    detected: t.detected_source_language ? t.detected_source_language.toLowerCase() : null
  }));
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

async function deeplKeyIfChosen() {
  const { provider } = await chrome.storage.sync.get({ provider: "google" });
  const { deeplKey } = await chrome.storage.local.get({ deeplKey: "" });
  return provider === "deepl" && deeplKey ? deeplKey : null;
}

async function translate(text, target, source) {
  const key = await deeplKeyIfChosen();
  if (key) {
    const result = await translateWithDeepl(text, target, key);
    if (result) return result;
  }
  if (source === "auto") {
    // The batch endpoint is limited less often than the single one; use it first.
    try {
      const [r] = await translateManyWithGoogle([text], target);
      if (r && r.translated) return { text: r.translated, detected: r.detected };
    } catch (_) { /* fall back to the single endpoint */ }
  }
  return translateWithGoogle(text, target, source);
}

async function translateMany(texts, target) {
  const key = await deeplKeyIfChosen();
  if (key) {
    const results = await translateManyWithDeepl(texts, target, key);
    if (results) return results;
  }
  return translateManyWithGoogle(texts, target);
}

chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
  if (!msg || !msg.type) return false;
  let job;
  if (msg.type === "translate") {
    job = translate(msg.text, msg.target, msg.source || "auto");
  } else if (msg.type === "translateMany") {
    job = translateMany(msg.texts || [], msg.target).then((results) => ({ results }));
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
