// Settings popup for Centauri Speak Flow.
const DEFAULTS = {
  fallbackLanguage: "en",
  myLanguage: (navigator.language || "en").split("-")[0],
  translateIncoming: true,
  translateOnEnter: false,
  provider: "google",
  enabled: true
};

const $ = (id) => document.getElementById(id);
const enabled = $("enabled");
const fallbackLanguage = $("fallbackLanguage");
const myLanguage = $("myLanguage");
const translateIncoming = $("translateIncoming");
const translateOnEnter = $("translateOnEnter");
const provider = $("provider");
const deeplKey = $("deeplKey");
const deeplBlock = $("deeplBlock");

for (const [code, name] of SF_LANGUAGES) {
  fallbackLanguage.add(new Option(name, code));
  myLanguage.add(new Option(name, code));
}

function showSaved() {
  $("saved").textContent = "Saved";
  setTimeout(() => ($("saved").textContent = ""), 1200);
}

function renderChats(pinnedLanguages, disabledChats, autoChats, incomingChats) {
  const ul = $("list");
  ul.textContent = "";
  const chats = Array.from(new Set([...Object.keys(pinnedLanguages), ...Object.keys(disabledChats), ...Object.keys(autoChats), ...Object.keys(incomingChats)]));
  if (!chats.length) { ul.innerHTML = '<li class="help">None</li>'; return; }
  for (const chat of chats) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    const parts = [];
    if (disabledChats[chat]) parts.push("off");
    if (pinnedLanguages[chat]) parts.push(sfLanguageName(pinnedLanguages[chat]));
    if (typeof incomingChats[chat] === "boolean") parts.push(incomingChats[chat] ? "translate received" : "no received translation");
    if (typeof autoChats[chat] === "boolean") parts.push(autoChats[chat] ? "auto on Enter" : "no auto on Enter");
    label.textContent = `${chat} · ${parts.join(", ")}`;
    label.title = label.textContent;
    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      const p = { ...pinnedLanguages }, d = { ...disabledChats }, a = { ...autoChats }, i = { ...incomingChats };
      delete p[chat]; delete d[chat]; delete a[chat]; delete i[chat];
      chrome.storage.local.set({ pinnedLanguages: p, disabledChats: d, autoChats: a, incomingChats: i }, () => renderChats(p, d, a, i));
    });
    li.append(label, remove);
    ul.append(li);
  }
}

chrome.storage.sync.get(DEFAULTS, (s) => {
  enabled.checked = s.enabled !== false;
  fallbackLanguage.value = s.fallbackLanguage;
  myLanguage.value = SF_LANGUAGES.some(([c]) => c === s.myLanguage) ? s.myLanguage : "en";
  translateIncoming.checked = s.translateIncoming !== false;
  translateOnEnter.checked = !!s.translateOnEnter;
  provider.value = s.provider;
  deeplBlock.hidden = s.provider !== "deepl";
});
chrome.storage.local.get({ pinnedLanguages: {}, disabledChats: {}, autoChats: {}, incomingChats: {}, deeplKey: "" }, (l) => {
  renderChats(l.pinnedLanguages || {}, l.disabledChats || {}, l.autoChats || {}, l.incomingChats || {});
  deeplKey.value = l.deeplKey;
});

enabled.addEventListener("change", () => chrome.storage.sync.set({ enabled: enabled.checked }, showSaved));
fallbackLanguage.addEventListener("change", () => chrome.storage.sync.set({ fallbackLanguage: fallbackLanguage.value }, showSaved));
translateOnEnter.addEventListener("change", () => chrome.storage.sync.set({ translateOnEnter: translateOnEnter.checked }, showSaved));
provider.addEventListener("change", () => {
  deeplBlock.hidden = provider.value !== "deepl";
  chrome.storage.sync.set({ provider: provider.value }, showSaved);
});
// The API key stays on this computer (local storage, not synced).
deeplKey.addEventListener("change", () => chrome.storage.local.set({ deeplKey: deeplKey.value.trim() }, showSaved));
myLanguage.addEventListener("change", () => chrome.storage.sync.set({ myLanguage: myLanguage.value }, showSaved));
translateIncoming.addEventListener("change", () => chrome.storage.sync.set({ translateIncoming: translateIncoming.checked }, showSaved));

// Asks the content script of the active tab for a report (counts only, no message text).
$("diag").addEventListener("click", async () => {
  const out = $("diagOut");
  out.hidden = false;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const report = await chrome.tabs.sendMessage(tab.id, { type: "diagnostics" });
    const text = JSON.stringify(report, null, 1);
    out.textContent = text;
    try { await navigator.clipboard.writeText(text); $("saved").textContent = "Copied to clipboard"; } catch (_) { $("saved").textContent = "Select the text above to copy it"; }
  } catch (e) {
    out.textContent = "Open WhatsApp Web, Telegram Web or Discord in this tab first (and reload it after updating the extension).";
  }
});
