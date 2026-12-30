// Settings popup for Centauri Speak Flow.
const DEFAULTS = {
  fallbackLanguage: "en",
  translateOnEnter: false,
  provider: "google",
  enabled: true
};

const $ = (id) => document.getElementById(id);
const enabled = $("enabled");
const fallbackLanguage = $("fallbackLanguage");
const translateOnEnter = $("translateOnEnter");
const provider = $("provider");
const deeplKey = $("deeplKey");
const deeplBlock = $("deeplBlock");

for (const [code, name] of SF_LANGUAGES) fallbackLanguage.add(new Option(name, code));

function showSaved() {
  $("saved").textContent = "Saved";
  setTimeout(() => ($("saved").textContent = ""), 1200);
}

function renderChats(pinnedLanguages, disabledChats) {
  const ul = $("list");
  ul.textContent = "";
  const chats = Array.from(new Set([...Object.keys(pinnedLanguages), ...Object.keys(disabledChats)]));
  if (!chats.length) { ul.innerHTML = '<li class="help">None</li>'; return; }
  for (const chat of chats) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    const parts = [];
    if (disabledChats[chat]) parts.push("off");
    if (pinnedLanguages[chat]) parts.push(sfLanguageName(pinnedLanguages[chat]));
    label.textContent = `${chat} · ${parts.join(", ")}`;
    label.title = label.textContent;
    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      const p = { ...pinnedLanguages }, d = { ...disabledChats };
      delete p[chat]; delete d[chat];
      chrome.storage.local.set({ pinnedLanguages: p, disabledChats: d }, () => renderChats(p, d));
    });
    li.append(label, remove);
    ul.append(li);
  }
}

chrome.storage.sync.get(DEFAULTS, (s) => {
  enabled.checked = s.enabled !== false;
  fallbackLanguage.value = s.fallbackLanguage;
  translateOnEnter.checked = !!s.translateOnEnter;
  provider.value = s.provider;
  deeplBlock.hidden = s.provider !== "deepl";
});
chrome.storage.local.get({ pinnedLanguages: {}, disabledChats: {}, deeplKey: "" }, (l) => {
  renderChats(l.pinnedLanguages || {}, l.disabledChats || {});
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
