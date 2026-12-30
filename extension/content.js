// Centauri Speak Flow: content script for WhatsApp Web, Telegram Web and Discord.
// Adds a button next to the chat input that translates what you typed into the
// language of the conversation (detected from the messages you received).
(function () {
  "use strict";

  const DEFAULT_SETTINGS = {
    fallbackLanguage: "en",
    myLanguage: (navigator.language || "en").split("-")[0],
    translateIncoming: true,
    translateOnEnter: false,
    enabled: true
  };
  let settings = { ...DEFAULT_SETTINGS };
  let disabledChats = {}; // chats where the translator is off: { chatKey: true }
  let incomingChats = {}; // per-chat override of "translate received messages": { chatKey: true | false }
  let autoChats = {}; // per-chat override of "translate on Enter": { chatKey: true | false }
  let pinnedLanguages = {}; // language chosen by hand per chat: { chatKey: "fr" }
  const detectedByChat = new Map(); // chatKey -> { language, fingerprint }
  let last = null; // { original, translated } to support undo
  let busy = false;
  let bypassInterceptor = false;

  // ---------- Sites ----------
  // These web apps change their HTML often: every selector lives here.
  const SITES = {
    whatsapp: {
      name: "WhatsApp",
      composer: "#main footer",
      input: '#main footer div[contenteditable="true"]',
      title: '#main header span[title], #main header span[dir="auto"]',
      incoming: "#main .message-in",
      messageText: "[data-pre-plain-text], span.selectable-text",
      send: [
        'footer button[aria-label="Send"]', 'footer button[aria-label="Enviar"]',
        'footer [data-icon="send"]', 'footer [data-icon="wds-ic-send-filled"]', 'footer [data-testid="send"]'
      ]
    },
    telegram: {
      // Covers both clients: web.telegram.org/k/ and web.telegram.org/a/
      name: "Telegram",
      composer: ".chat-input, .Composer",
      input: '.chat-input .input-message-input[contenteditable="true"]:not(.i-fake), #editable-message-text',
      title: ".chat-info .peer-title, .MiddleHeader .fullName, .MiddleHeader .title h3",
      incoming: ".bubbles .bubble.is-in, .messages-container .Message:not(.own)",
      messageText: ".translatable-message, .text-content, .message",
      send: [".chat-input .btn-send", ".Composer button.send", "#message-compose button.send"],
      // The attach and emoji buttons sit on top of the message field, so the button goes
      // outside it, right before the round send button.
      anchor: [".chat-input .btn-send-container", ".Composer > .send", ".Composer > button.main-button"]
    },
    discord: {
      name: "Discord",
      composer: '[class*="channelTextArea"]',
      input: '[class*="channelTextArea"] [role="textbox"][contenteditable="true"]',
      // Discord does not mark your own messages: texts written through this extension are skipped.
      incoming: 'li[id^="chat-messages-"]',
      messageText: '[id^="message-content-"]',
      useLastText: true, // the first match can be the quote of a reply
      titleFromDocument: true,
      selectionDelay: 160, // Slate syncs the DOM selection on a ~100 ms throttle
      send: [] // Discord sends with Enter
    }
  };
  const host = location.hostname;
  const site = host.endsWith("whatsapp.com") ? SITES.whatsapp
    : host.endsWith("telegram.org") ? SITES.telegram
    : SITES.discord;
  document.documentElement.classList.add("sf-site-" + site.name.toLowerCase());
  const ownTexts = new Set(); // texts written by us, never treated as "received"

  // ---------- Settings ----------
  chrome.storage.sync.get(DEFAULT_SETTINGS, (r) => { settings = { ...DEFAULT_SETTINGS, ...r }; ensureButton(); });
  chrome.storage.local.get({ pinnedLanguages: {}, disabledChats: {}, autoChats: {}, incomingChats: {} }, (r) => {
    autoChats = r.autoChats || {};
    incomingChats = r.incomingChats || {};
    pinnedLanguages = r.pinnedLanguages || {};
    disabledChats = r.disabledChats || {};
    refreshButton();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") for (const k in changes) settings[k] = changes[k].newValue;
    if (area === "local" && changes.pinnedLanguages) pinnedLanguages = changes.pinnedLanguages.newValue || {};
    if (area === "local" && changes.incomingChats) incomingChats = changes.incomingChats.newValue || {};
    if (area === "sync" && (changes.myLanguage || changes.translateIncoming)) clearIncoming();
    if (area === "local" && changes.incomingChats) clearIncoming();
    if (area === "local" && changes.autoChats) autoChats = changes.autoChats.newValue || {};
    if (area === "local" && changes.disabledChats) disabledChats = changes.disabledChats.newValue || {};
    ensureButton();
    refreshButton();
    scheduleIncoming();
  });

  // ---------- Helpers ----------
  function askBackground(msg) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          if (!r || !r.ok) return reject(new Error((r && r.error) || "No response from the translator"));
          resolve(r);
        });
      } catch (e) {
        reject(new Error("The extension was updated. Please reload the page."));
      }
    });
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const normalize = (s) => (s || "").replace(/\s+/g, " ").trim();

  function inputBox() { return document.querySelector(site.input); }

  function composer() {
    const el = inputBox();
    return (el && el.closest(site.composer)) || document.querySelector(site.composer);
  }

  // Readable chat id, also used as storage key: "Telegram · Pierre".
  function chatKey() {
    let name = "";
    if (site.titleFromDocument) {
      name = document.title.replace(/^\(\d+\)\s*/, "").split("|").map((x) => x.trim())
        .filter((x) => x && !/^discord$/i.test(x)).join(" · ").replace(/\s*-\s*Discord$/i, "");
    } else {
      const el = document.querySelector(site.title);
      name = el ? (el.getAttribute("title") || el.textContent || "").trim() : "";
    }
    return name ? site.name + " · " + name : "";
  }

  function chatName() { return chatKey().replace(/^[^·]+·\s*/, ""); }

  function isActiveHere() {
    const k = chatKey();
    return settings.enabled !== false && !(k && disabledChats[k]);
  }

  // Whether Enter translates before sending in the current chat.
  function autoOnEnter() {
    const k = chatKey();
    if (k && typeof autoChats[k] === "boolean") return autoChats[k];
    return !!settings.translateOnEnter;
  }

  // Turns editor content into plain text, keeping emojis (<img alt>) and line breaks.
  function textOf(node) {
    const blocks = [];
    let line = "";
    const walk = (n) => {
      if (n.nodeType === Node.TEXT_NODE) { line += n.data; return; }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      const tag = n.tagName;
      if (tag === "IMG") { line += n.getAttribute("alt") || ""; return; }
      if (tag === "BR") { line += "\n"; return; }
      const isBlock = tag === "P" || tag === "DIV";
      if (isBlock && line) { blocks.push(line); line = ""; }
      n.childNodes.forEach(walk);
      if (isBlock) { blocks.push(line); line = ""; }
    };
    node.childNodes.forEach(walk);
    if (line) blocks.push(line);
    return blocks.join("\n").replace(/[\u200b\ufeff]/g, "").replace(/\n+$/, "");
  }

  // Selects the whole editor content and gives the editor time to sync its selection.
  async function selectAll(el) {
    el.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    await wait(site.selectionDelay || 40);
  }

  // Replaces the editor text in a way the chat app registers
  // (WhatsApp uses Lexical, Discord uses Slate, Telegram uses its own editor).
  async function setText(el, text) {
    await selectAll(el);
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    await wait(80);
    if (normalize(textOf(el)) === normalize(text)) return true;
    // Fallback: insertText over the full selection.
    await selectAll(el);
    document.execCommand("insertText", false, text);
    await wait(80);
    return normalize(textOf(el)) === normalize(text);
  }

  // ---------- Conversation language ----------
  // Text element of a message. Selectors are tried in order (most specific first).
  function messageTextElement(m) {
    for (const sel of site.messageText.split(",")) {
      const all = m.querySelectorAll(sel.trim());
      if (all.length) return all[site.useLastText ? all.length - 1 : 0];
    }
    return null;
  }

  function messageTextOf(t) {
    const clone = t.cloneNode(true);
    clone.querySelectorAll(".sf-incoming, .time, .time-inner, .reactions, time").forEach((n) => n.remove());
    return normalize(textOf(clone) || clone.textContent);
  }

  function receivedTexts() {
    const messages = Array.from(document.querySelectorAll(site.incoming)).slice(-25);
    const texts = [];
    for (const m of messages) {
      const t = messageTextElement(m);
      const s = t ? messageTextOf(t) : "";
      if (s && /\p{L}{2,}/u.test(s) && !ownTexts.has(s)) texts.push(s);
    }
    return texts.slice(-12);
  }

  async function conversationLanguage() {
    const key = chatKey();
    if (key && pinnedLanguages[key]) return { language: pinnedLanguages[key], source: "pinned" };
    const texts = receivedTexts();
    if (!texts.length) return { language: settings.fallbackLanguage, source: "fallback" };
    const sample = texts.join("\n").slice(-1500);
    const fingerprint = sample.length + ":" + sample.slice(-80);
    const cached = detectedByChat.get(key);
    if (cached && cached.fingerprint === fingerprint) return { language: cached.language, source: "detected" };
    const r = await askBackground({ type: "detect", text: sample });
    const language = r.detected || settings.fallbackLanguage;
    detectedByChat.set(key, { language, fingerprint });
    return { language, source: "detected" };
  }

  // ---------- Translation ----------
  async function translateInput({ beforeSend = false } = {}) {
    const el = inputBox();
    if (!el || busy) return false;
    const original = textOf(el);
    if (!normalize(original)) { if (!beforeSend) toast("Type something to translate."); return false; }
    busy = true;
    setBusy(true);
    try {
      const { language } = await conversationLanguage();
      updateBadge(language);
      const r = await askBackground({ type: "translate", text: original, target: language });
      if (r.detected && sfSameLanguage(r.detected, language)) {
        if (!beforeSend) toast(`Already in ${sfLanguageName(language)}.`);
        return true;
      }
      const translated = r.text;
      if (!normalize(translated)) throw new Error("the translator returned an empty text");
      const ok = await setText(el, translated);
      if (!ok) {
        toast("Could not write the translation into the chat. It was copied to the clipboard.");
        try { await navigator.clipboard.writeText(translated); } catch (_) { /* no permission */ }
        return false;
      }
      last = { original, translated };
      ownTexts.add(normalize(original));
      ownTexts.add(normalize(translated));
      if (!beforeSend) toast(`Translated from ${sfLanguageName(r.detected)} to ${sfLanguageName(language)}.`, true);
      return true;
    } catch (e) {
      toast("Translation failed: " + e.message);
      return false;
    } finally {
      busy = false;
      setBusy(false);
    }
  }

  async function undo() {
    const el = inputBox();
    if (!el || !last) return;
    if (normalize(textOf(el)) !== normalize(last.translated)) { last = null; return; }
    await setText(el, last.original);
    last = null;
    hideToast();
  }

  function pressSend() {
    for (const s of site.send) {
      const n = document.querySelector(s);
      const b = n && (n.closest("button") || n.closest('[role="button"]') || n);
      if (b) { b.click(); return true; }
    }
    const el = inputBox();
    if (!el) return false;
    bypassInterceptor = true;
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    bypassInterceptor = false;
    return true;
  }

  // Enter: translate and send (when enabled in settings). Alt+T: translate.
  document.addEventListener("keydown", async (ev) => {
    const el = inputBox();
    if (!el || !el.contains(ev.target) || !isActiveHere()) return;
    if (ev.altKey && !ev.ctrlKey && !ev.metaKey && (ev.key === "t" || ev.key === "T" || ev.code === "KeyT")) {
      ev.preventDefault(); ev.stopPropagation();
      translateInput();
      return;
    }
    if (bypassInterceptor || !autoOnEnter()) return;
    if (ev.key !== "Enter" || ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey || ev.isComposing) return;
    if (!normalize(textOf(el))) return;
    // If the text is the translation we just made, let it go through unchanged.
    if (last && normalize(textOf(el)) === normalize(last.translated)) { last = null; return; }
    ev.preventDefault(); ev.stopImmediatePropagation();
    if (busy) return;
    const ok = await translateInput({ beforeSend: true });
    if (ok) { last = null; pressSend(); }
  }, true);

  // ---------- Translations of received messages ----------
  // Shows, inside each of the last 15 received bubbles, the translation into your language.
  const INCOMING_LIMIT = 15;
  const incomingCache = new Map(); // "lang|text" -> { translated, detected } | { same: true } | Promise
  let incomingTimer = null;
  let incomingPaused = false; // set after an error (e.g. rate limit) until the chat changes

  function incomingOn() {
    if (!isActiveHere()) return false;
    const k = chatKey();
    if (k && typeof incomingChats[k] === "boolean") return incomingChats[k];
    return settings.translateIncoming !== false;
  }

  function clearIncoming() {
    document.querySelectorAll(".sf-incoming").forEach((n) => n.remove());
  }

  function scheduleIncoming() {
    clearTimeout(incomingTimer);
    incomingTimer = setTimeout(translateIncoming, 500);
  }

  async function translateIncoming() {
    if (!incomingOn()) { clearIncoming(); return; }
    if (incomingPaused) return;
    const target = settings.myLanguage || "en";
    const messages = Array.from(document.querySelectorAll(site.incoming)).slice(-INCOMING_LIMIT);
    for (const m of messages) {
      const t = messageTextElement(m);
      if (!t) continue;
      const text = messageTextOf(t);
      if (!text || !/\p{L}{2,}/u.test(text) || ownTexts.has(text)) continue;
      const shown = t.nextElementSibling && t.nextElementSibling.classList.contains("sf-incoming") ? t.nextElementSibling : null;
      if (shown && shown.dataset.source === text) continue;
      if (shown) shown.remove();
      const key = target + "|" + text;
      let entry = incomingCache.get(key);
      if (!entry) {
        entry = askBackground({ type: "translate", text, target })
          .then((r) => (r.detected && sfSameLanguage(r.detected, target)) || normalize(r.text) === text
            ? { same: true } : { translated: r.text, detected: r.detected });
        incomingCache.set(key, entry);
      }
      let result;
      try {
        result = await entry;
      } catch (e) {
        incomingCache.delete(key);
        incomingPaused = true;
        toast("Could not translate received messages: " + e.message);
        return;
      }
      incomingCache.set(key, result);
      if (result.same || !document.contains(t)) continue;
      if (t.nextElementSibling && t.nextElementSibling.classList.contains("sf-incoming")) continue;
      const box = document.createElement("div");
      box.className = "sf-incoming";
      box.dataset.source = text;
      box.innerHTML = `<span class="sf-incoming-label">${escapeHtml(sfLanguageName(result.detected) || "Translated")} → ${escapeHtml(sfLanguageName(target))}</span>`;
      const body = document.createElement("div");
      body.className = "sf-incoming-text";
      body.textContent = result.translated;
      box.appendChild(body);
      t.insertAdjacentElement("afterend", box);
    }
  }

  // ---------- UI ----------
  const ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12.87 15.07l-2.54-2.51.03-.03A17.52 17.52 0 0014.07 6H17V4h-7V2H8v2H1v2h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z"/></svg>';

  let button = null, badge = null, menu = null, toastBox = null, toastTimer = null;

  function createButton() {
    const wrap = document.createElement("div");
    wrap.className = "sf-wrap";
    wrap.innerHTML = `<button type="button" class="sf-button">${ICON}<span class="sf-badge"></span></button>`;
    button = wrap.querySelector(".sf-button");
    badge = wrap.querySelector(".sf-badge");
    button.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the editor
    button.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      closeMenu();
      if (!isActiveHere()) { toast("Translator is off in this chat. Right-click to turn it on."); return; }
      translateInput();
    });
    button.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); toggleMenu(); });
    return wrap;
  }

  // Finds the flex row inside the composer that holds the attach/emoji buttons and the input.
  function insertionPoint(el, root) {
    let a = el;
    while (a && a.parentElement && a.parentElement !== root.parentElement) {
      const p = a.parentElement;
      const cs = getComputedStyle(p);
      if (cs.display.includes("flex") && !cs.flexDirection.startsWith("column") && p.children.length >= 2 &&
          Array.from(p.children).some((c) => c !== a && c.querySelector &&
            (c.matches("button,[role=button]") || c.querySelector("button,[role=button]")))) {
        return { parent: p, before: a };
      }
      if (p === root) break;
      a = p;
    }
    return null;
  }

  function ensureButton() {
    if (settings.enabled === false) {
      document.querySelectorAll(".sf-wrap").forEach((n) => n.remove());
      closeMenu(); hideToast();
      return;
    }
    const root = composer();
    const el = inputBox();
    if (!root || !el) return;
    if (root.querySelector(".sf-wrap")) return;
    const wrap = createButton();
    const anchor = (site.anchor || []).map((s) => root.querySelector(s)).find(Boolean);
    const point = anchor ? { parent: anchor.parentElement, before: anchor } : insertionPoint(el, root);
    if (point) {
      point.parent.insertBefore(wrap, point.before);
    } else {
      wrap.classList.add("sf-floating");
      if (getComputedStyle(root).position === "static") root.style.position = "relative";
      root.appendChild(wrap);
    }
    refreshButton();
  }

  function updateBadge(language) {
    if (!badge) return;
    const key = chatKey();
    const off = !!(key && disabledChats[key]);
    button.classList.toggle("sf-off", off);
    if (off) {
      badge.textContent = "OFF";
      badge.classList.remove("sf-pinned");
      button.title = "Translator is off in this chat\nRight-click: turn on or choose language";
      return;
    }
    badge.textContent = language ? String(language).split("-")[0].toUpperCase() : "";
    badge.classList.toggle("sf-pinned", !!(key && pinnedLanguages[key]));
    const auto = autoOnEnter();
    button.classList.toggle("sf-auto", auto);
    button.title = `Translate to ${sfLanguageName(language) || "the chat language"} (Alt+T)` +
      (key && pinnedLanguages[key] ? " · language pinned for this chat" : "") +
      (auto ? "\nAuto-translate on Enter is on" : "") +
      "\nRight-click: choose language or turn off";
  }

  let refreshTimer = null;
  function refreshButton() {
    if (!button || !document.contains(button)) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      const key = chatKey();
      if (key && disabledChats[key]) { updateBadge(""); return; }
      try { const { language } = await conversationLanguage(); updateBadge(language); } catch (_) { updateBadge(""); }
    }, 400);
  }

  function setBusy(on) { if (button) button.classList.toggle("sf-busy", on); }

  function toggleMenu() { if (menu) closeMenu(); else openMenu(); }

  function closeMenu() {
    if (menu) { menu.remove(); menu = null; }
    document.removeEventListener("mousedown", onOutsideClick, true);
  }

  function openMenu() {
    const key = chatKey();
    menu = document.createElement("div");
    menu.className = "sf-menu";
    const pinned = key && pinnedLanguages[key];
    const off = !!(key && disabledChats[key]);
    const detected = detectedByChat.get(key);
    const options = [["", "Automatic" + (detected ? ` (detected: ${sfLanguageName(detected.language)})` : "")]].concat(SF_LANGUAGES);
    menu.innerHTML =
      (key ? `<button type="button" data-toggle="1" class="sf-menu-toggle">${off ? "Turn on translator in this chat" : "Turn off translator in this chat"}</button>` +
        (off ? "" : `<button type="button" data-auto="1" class="sf-menu-toggle sf-check${autoOnEnter() ? " sf-checked" : ""}">Auto-translate on Enter</button>` +
          `<button type="button" data-incoming="1" class="sf-menu-toggle sf-check${incomingOn() ? " sf-checked" : ""}">Translate received messages</button>`) +
        "<hr>" : "") +
      `<div class="sf-menu-title">Language for ${key ? "“" + escapeHtml(chatName()) + "”" : "this chat"}</div>` +
      options.map(([c, n]) => `<button type="button" data-lang="${c}" class="${(pinned || "") === c ? "sf-active" : ""}">${escapeHtml(n)}</button>`).join("");
    menu.addEventListener("mousedown", (e) => e.preventDefault());
    menu.addEventListener("click", (e) => {
      if (e.target.closest("button[data-toggle]")) {
        const next = { ...disabledChats };
        if (disabledChats[key]) delete next[key]; else next[key] = true;
        disabledChats = next;
        chrome.storage.local.set({ disabledChats: next });
        closeMenu();
        refreshButton();
        if (next[key]) clearIncoming(); else scheduleIncoming();
        return;
      }
      if (e.target.closest("button[data-auto]")) {
        const next = { ...autoChats };
        const value = !autoOnEnter();
        // Store only when it differs from the global setting, so the global switch keeps working.
        if (value === !!settings.translateOnEnter) delete next[key]; else next[key] = value;
        autoChats = next;
        chrome.storage.local.set({ autoChats: next });
        closeMenu();
        refreshButton();
        toast(value ? "Auto-translate on Enter is on in this chat." : "Auto-translate on Enter is off in this chat.");
        return;
      }
      if (e.target.closest("button[data-incoming]")) {
        const next = { ...incomingChats };
        const value = !incomingOn();
        if (value === (settings.translateIncoming !== false)) delete next[key]; else next[key] = value;
        incomingChats = next;
        chrome.storage.local.set({ incomingChats: next });
        closeMenu();
        if (!value) clearIncoming(); else scheduleIncoming();
        return;
      }
      const b = e.target.closest("button[data-lang]");
      if (!b) return;
      const next = { ...pinnedLanguages };
      if (b.dataset.lang) next[key] = b.dataset.lang; else delete next[key];
      pinnedLanguages = next;
      chrome.storage.local.set({ pinnedLanguages: next });
      closeMenu();
      refreshButton();
    });
    document.body.appendChild(menu);
    const r = button.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, r.top - menu.offsetHeight - 8) + "px";
    setTimeout(() => document.addEventListener("mousedown", onOutsideClick, true), 0);
  }

  function onOutsideClick(e) {
    if (menu && !menu.contains(e.target) && !button.contains(e.target)) closeMenu();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  function toast(text, withUndo = false) {
    if (!toastBox) {
      toastBox = document.createElement("div");
      toastBox.className = "sf-toast";
      document.body.appendChild(toastBox);
    }
    toastBox.innerHTML = `<span>${escapeHtml(text)}</span>` + (withUndo ? '<button type="button">Undo</button>' : "");
    const b = toastBox.querySelector("button");
    if (b) { b.addEventListener("mousedown", (e) => e.preventDefault()); b.addEventListener("click", undo); }
    const root = composer();
    if (root) {
      const r = root.getBoundingClientRect();
      toastBox.style.left = (r.left + r.width / 2) + "px";
      toastBox.style.top = (r.top - 12) + "px";
    }
    toastBox.classList.add("sf-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, withUndo ? 6000 : 3500);
  }

  function hideToast() { if (toastBox) toastBox.classList.remove("sf-visible"); }

  // ---------- Watch for chat changes (these are single-page apps) ----------
  let currentChat = "";
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      ensureButton();
      const k = chatKey();
      if (k !== currentChat) { currentChat = k; last = null; incomingPaused = false; closeMenu(); refreshButton(); }
      scheduleIncoming();
    }, 250);
  }).observe(document.body, { childList: true, subtree: true });
  ensureButton();
})();
