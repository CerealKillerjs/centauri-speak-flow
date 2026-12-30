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
  let incomingChats = {}; // per-chat override of "translate messages": { chatKey: true | false }
  let autoChats = {}; // per-chat override of "translate on Enter": { chatKey: true | false }
  let pinnedLanguages = {}; // language chosen by hand per chat: { chatKey: "fr" }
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
      // Tried in order. Dec 2026 HTML uses data-testid; older versions only spans.
      title: '#main [data-testid="conversation-info-header-chat-title"], #main header span[dir="auto"][title], #main header span[dir="auto"]',
      collect: collectWhatsApp,
      messageText: 'span.selectable-text, [data-testid="selectable-text"], [data-pre-plain-text]',
      quote: '[data-testid="quoted-message"], .quoted-mention, [aria-label="Quoted message"]',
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
      outgoing: ".bubbles .bubble.is-out, .messages-container .Message.own",
      messageText: ".translatable-message, .text-content, .message",
      quote: ".reply, .EmbeddedMessage",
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
      quote: '[id^="message-reply-context-"], [class*="repliedMessage"]',
      useLastText: true, // the first match can be the quote of a reply
      titleFromDocument: true,
      selectionDelay: 160, // Slate syncs the DOM selection on a ~100 ms throttle
      send: [] // Discord sends with Enter
    }
  };
  SITES.gmail = {
    name: "Gmail",
    gmail: true,
    // Gmail's compose body has kept these attributes for years; aria-labels are localised, so they are not used.
    body: '[g_editable="true"][contenteditable="true"], div.editable[contenteditable="true"][role="textbox"]',
    toolbarRow: "tr.btC", // bottom bar of a compose window (Send, formatting, attach…)
    sendCell: "td.gU.Up",
    subject: 'input[name="subjectbox"]',
    recipients: '[data-hovercard-id*="@"], span[email]',
    threadSubject: "h2.hP",
    threadMessages: "div.a3s", // bodies of the messages shown in a conversation
    // Parts of the body that are never translated
    keep: '.gmail_signature, [data-smartmail="gmail_signature"], .gmail_quote, blockquote, .gmail_extra, .yj6qo, .ajR, .sf-incoming',
    send: []
  };
  const host = location.hostname;
  const site = host.endsWith("whatsapp.com") ? SITES.whatsapp
    : host.endsWith("telegram.org") ? SITES.telegram
    : host === "mail.google.com" ? SITES.gmail
    : SITES.discord;
  document.documentElement.classList.add("sf-site-" + site.name.toLowerCase());
  const ownTexts = new Set(); // texts written by us, never treated as "received"

  // WhatsApp: every message row, marked as incoming or outgoing.
  // Dec 2026: [role="row"] > div[data-testid="conv-msg-<id>"][data-id="<id>"], with no in/out class.
  // Older: data-id="true_<chat>_<id>" (sent) / "false_…" (received) and .message-in / .message-out.
  function collectWhatsApp() {
    const main = document.querySelector("#main");
    if (!main) return [];
    let rows = Array.from(main.querySelectorAll('[data-testid^="conv-msg-"], [data-id^="true_"], [data-id^="false_"], [role="row"] > [data-id]'));
    if (!rows.length) rows = Array.from(main.querySelectorAll(".message-in, .message-out"));
    const set = new Set(rows);
    rows = rows.filter((r) => { for (let p = r.parentElement; p && p !== main; p = p.parentElement) if (set.has(p)) return false; return true; });
    const list = main.querySelector('[data-testid="conversation-panel-messages"]') || main;
    return rows.map((el) => ({ el, incoming: !whatsAppIsOutgoing(el, list) }));
  }

  function iconNames(el) {
    const out = [];
    el.querySelectorAll("[data-icon]").forEach((n) => out.push(n.getAttribute("data-icon")));
    el.querySelectorAll("svg > title").forEach((n) => out.push(n.textContent || ""));
    return out.join(" ").toLowerCase();
  }

  function whatsAppIsOutgoing(el, list) {
    const id = el.getAttribute("data-id") || "";
    if (id.startsWith("true_")) return true;
    if (id.startsWith("false_")) return false;
    if (el.matches(".message-out") || el.querySelector(".message-out")) return true;
    if (el.matches(".message-in") || el.querySelector(".message-in")) return false;
    // Accessible author label: "You:" / "Tú:" on your own bubbles.
    for (const s of el.querySelectorAll("span[aria-label]")) {
      const l = (s.getAttribute("aria-label") || "").trim();
      if (!/:$/.test(l) || s.closest(site.quote)) continue;
      return /^(t[uú]|you|vous|du|tu|voc[eê])\s*:$/i.test(l);
    }
    const icons = iconNames(el);
    if (/tail-out|msg-dblcheck|msg-check|wds-ic-read|ic-done|msg-time/.test(icons)) return true;
    if (/tail-in/.test(icons)) return false;
    // Last resort: your own bubbles are on the right.
    const b = el.querySelector('[data-testid="msg-container"]') || el.firstElementChild || el;
    const br = b.getBoundingClientRect(), lr = list.getBoundingClientRect();
    if (!br.width || !lr.width) return false;
    return (br.left + br.right) / 2 > (lr.left + lr.right) / 2;
  }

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

  function inputBox() {
    if (site.gmail) return activeCompose && document.contains(activeCompose) ? activeCompose.querySelector(site.body) : null;
    return document.querySelector(site.input);
  }

  function composer() {
    if (site.gmail) return activeCompose;
    const el = inputBox();
    return (el && el.closest(site.composer)) || document.querySelector(site.composer);
  }

  // Readable chat id, also used as storage key: "Telegram · Pierre".
  function chatKey() {
    if (site.gmail) return gmailKey(activeCompose);
    let name = "";
    if (site.titleFromDocument) {
      name = document.title.replace(/^\(\d+\)\s*/, "").split("|").map((x) => x.trim())
        .filter((x) => x && !/^discord$/i.test(x)).join(" · ").replace(/\s*-\s*Discord$/i, "");
    } else {
      for (const sel of site.title.split(/,(?![^\[]*\])/)) {
        const el = document.querySelector(sel.trim());
        name = el ? (el.getAttribute("title") || el.textContent || "").trim() : "";
        if (name) break;
      }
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

  // ---------- Reading messages ----------
  // Text element of a message (outside any quoted reply). Selectors are tried in order.
  function messageTextElement(m) {
    for (const sel of site.messageText.split(/,(?![^\[]*\])/)) {
      const all = Array.from(m.querySelectorAll(sel.trim())).filter((n) => !(site.quote && n.closest(site.quote)) && !n.closest(".sf-incoming"));
      if (all.length) return all[site.useLastText ? all.length - 1 : 0];
    }
    return null;
  }

  function messageTextOf(t) {
    const clone = t.cloneNode(true);
    clone.querySelectorAll(".sf-incoming, .time, .time-inner, .reactions, time").forEach((n) => n.remove());
    return normalize(textOf(clone) || clone.textContent);
  }

  // Messages of the open chat, oldest first: [{ el, textEl, text, incoming }]
  function collectMessages() {
    if (site.gmail) return [];
    let rows;
    if (site.collect) rows = site.collect();
    else if (site.outgoing) {
      const inc = new Set(document.querySelectorAll(site.incoming));
      rows = Array.from(document.querySelectorAll(site.incoming + ", " + site.outgoing)).map((el) => ({ el, incoming: inc.has(el) }));
    } else rows = Array.from(document.querySelectorAll(site.incoming)).map((el) => ({ el, incoming: true }));
    const out = [];
    for (const r of rows) {
      const textEl = messageTextElement(r.el);
      if (!textEl) continue;
      const text = messageTextOf(textEl);
      if (!text || !/\p{L}{2,}/u.test(text)) continue;
      out.push({ ...r, textEl, text, incoming: r.incoming && !ownTexts.has(text) });
    }
    return out;
  }

  function receivedMessages(limit) {
    return collectMessages().filter((m) => m.incoming).slice(-limit);
  }

  // ---------- Message analysis (language + translation into my language) ----------
  // One request translates a whole batch of messages into my language and also tells
  // the language of each one. Results are cached per text for the whole page session.
  const analysis = new Map(); // "target|text" -> Promise<{ translated, detected }>
  let analysisError = null;
  let pausedUntil = 0;

  function analyze(texts, target) {
    const missing = texts.filter((t) => !analysis.has(target + "|" + t));
    for (let i = 0; i < missing.length;) {
      const batch = [];
      let size = 0;
      while (i < missing.length && batch.length < 20 && size + missing[i].length < 4000) { size += missing[i].length; batch.push(missing[i++]); }
      if (!batch.length) batch.push(missing[i++]);
      const job = askBackground({ type: "translateMany", texts: batch, target }).then((r) => r.results);
      batch.forEach((t, n) => {
        const key = target + "|" + t;
        const p = job.then((results) => results[n] || { translated: "", detected: null });
        p.catch(() => analysis.delete(key));
        analysis.set(key, p);
      });
    }
    return Promise.all(texts.map((t) => analysis.get(target + "|" + t)));
  }

  // ---------- Conversation language ----------
  const lastDetected = new Map(); // chatKey -> language (shown in the menu)

  // Each of the last 12 received messages votes for its language; longer and more
  // recent messages weigh more, so a short "ok" or an old message does not decide it.
  async function conversationLanguage() {
    if (site.gmail) return gmailLanguage(activeCompose);
    const key = chatKey();
    if (key && pinnedLanguages[key]) return { language: pinnedLanguages[key], source: "pinned" };
    const msgs = receivedMessages(12);
    if (!msgs.length) return { language: settings.fallbackLanguage, source: "fallback" };
    const results = await analyze(msgs.map((m) => m.text), settings.myLanguage || "en");
    const votes = {};
    results.forEach((r, i) => {
      if (!r || !r.detected || r.detected === "und") return;
      const lang = r.detected.toLowerCase();
      const letters = (msgs[i].text.match(/\p{L}/gu) || []).length;
      const weight = Math.min(letters, 120) * (1 + i / msgs.length);
      votes[lang] = (votes[lang] || 0) + weight;
    });
    const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    const language = best ? best[0] : settings.fallbackLanguage;
    if (key) lastDetected.set(key, language);
    return { language, source: best ? "detected" : "fallback" };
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
    if (site.gmail) { gmailUndo(); return; }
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
    if (site.gmail) {
      const body = ev.target && ev.target.closest && ev.target.closest(site.body);
      if (!body || !(ev.altKey && !ev.ctrlKey && !ev.metaKey && (ev.key === "t" || ev.key === "T" || ev.code === "KeyT"))) return;
      ev.preventDefault(); ev.stopPropagation();
      const root = gmailRoot(body);
      if (root && root._sfWrap) { activate(root._sfWrap); if (isActiveHere()) gmailTranslate(root); }
      return;
    }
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

  // ---------- Translations of chat messages ----------
  // Shows, inside each of the last 15 bubbles (received and your own), the translation into my
  // language, so the whole conversation can be followed. Only received messages decide the chat language.
  const INCOMING_LIMIT = 15;
  let incomingTimer = null;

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
    incomingTimer = setTimeout(translateIncoming, 400);
  }

  function shownBox(textEl) {
    const n = textEl.nextElementSibling;
    return n && n.classList.contains("sf-incoming") ? n : null;
  }

  async function translateIncoming() {
    if (site.gmail) return;
    if (!incomingOn()) { clearIncoming(); return; }
    if (Date.now() < pausedUntil) return;
    const target = settings.myLanguage || "en";
    const msgs = collectMessages().slice(-INCOMING_LIMIT).filter((m) => {
      const box = shownBox(m.textEl);
      if (box && box.dataset.source === m.text && box.dataset.target === target) return false;
      if (box) box.remove();
      return true;
    });
    if (!msgs.length) return;
    let results;
    try {
      results = await analyze(msgs.map((m) => m.text), target);
      analysisError = null;
    } catch (e) {
      analysisError = e.message;
      pausedUntil = Date.now() + 60000; // try again in a minute
      toast("Could not translate the chat messages: " + e.message);
      return;
    }
    msgs.forEach((m, i) => {
      const r = results[i];
      if (!r || !r.translated || !document.contains(m.textEl) || shownBox(m.textEl)) return;
      if ((r.detected && sfSameLanguage(r.detected, target)) || normalize(r.translated) === m.text) return;
      const box = document.createElement("div");
      box.className = "sf-incoming";
      box.dataset.source = m.text;
      box.dataset.target = target;
      box.innerHTML = `<span class="sf-incoming-label">${escapeHtml(sfLanguageName(r.detected) || "Translated")} → ${escapeHtml(sfLanguageName(target))}</span>`;
      const body = document.createElement("div");
      body.className = "sf-incoming-text";
      body.textContent = r.translated;
      box.appendChild(body);
      m.textEl.insertAdjacentElement("afterend", box);
    });
  }

  // ---------- Gmail ----------
  // A button in the bottom bar of every compose window (new message, reply, forward).
  // Translates the body keeping formatting, signature and quoted text, and the subject of new emails.
  let activeCompose = null;
  let gmailSignature = "";
  const gmailUndoState = new WeakMap(); // compose root -> { html, subject }

  function gmailRoot(body) {
    let el = body;
    for (let i = 0; el && i < 30; i++, el = el.parentElement) {
      if (el.querySelector && el.querySelector(site.toolbarRow) && el.contains(body)) return el;
    }
    return body.parentElement;
  }

  function gmailEnsureButtons() {
    for (const body of document.querySelectorAll(site.body)) {
      const root = gmailRoot(body);
      if (!root || (root._sfWrap && root.contains(root._sfWrap))) continue;
      const wrap = createButton();
      wrap._sfRoot = root;
      root._sfWrap = wrap;
      wrap.classList.add("sf-gmail");
      const row = root.querySelector(site.toolbarRow);
      const sendCell = row && row.querySelector(site.sendCell);
      if (row) {
        const td = document.createElement("td");
        td.className = "sf-gmail-cell";
        td.appendChild(wrap);
        if (sendCell && sendCell.nextSibling) row.insertBefore(td, sendCell.nextSibling); else row.appendChild(td);
      } else {
        wrap.classList.add("sf-floating");
        if (getComputedStyle(root).position === "static") root.style.position = "relative";
        root.appendChild(wrap);
      }
      body.addEventListener("focus", () => activate(wrap));
    }
    refreshButton();
  }

  function gmailIsReply(root) {
    const subject = root && root.querySelector(site.subject);
    const visible = subject && subject.offsetParent !== null;
    return !visible || /^(re|fwd?|rv|tr|aw|wg|r):/i.test((subject.value || "").trim());
  }

  function gmailRecipient(root) {
    const chip = root && root.querySelector(site.recipients);
    if (!chip) return "";
    return (chip.getAttribute("data-hovercard-id") || chip.getAttribute("email") || "").trim().toLowerCase();
  }

  // Storage key: the thread subject for replies, the first recipient for new emails.
  function gmailKey(root) {
    if (!root) return "";
    const thread = document.querySelector(site.threadSubject);
    if (gmailIsReply(root) && thread && thread.textContent.trim()) return "Gmail · " + thread.textContent.trim();
    const to = gmailRecipient(root);
    return to ? "Gmail · " + to : "";
  }

  // Texts of the emails received in the open conversation (outside any compose window).
  function gmailThreadTexts(root) {
    const out = [];
    for (const m of document.querySelectorAll(site.threadMessages)) {
      if (root && root.contains(m)) continue;
      const clone = m.cloneNode(true);
      clone.querySelectorAll(site.keep).forEach((n) => n.remove());
      const t = normalize(clone.innerText || clone.textContent).slice(0, 1500);
      if (/\p{L}{3,}/u.test(t)) out.push(t);
    }
    return out.slice(-3);
  }

  async function gmailLanguage(root) {
    const key = gmailKey(root);
    if (key && pinnedLanguages[key]) return { language: pinnedLanguages[key], source: "pinned" };
    const texts = gmailIsReply(root) ? gmailThreadTexts(root) : [];
    if (!texts.length) return { language: settings.fallbackLanguage, source: "fallback" };
    const results = await analyze(texts, settings.myLanguage || "en");
    const votes = {};
    results.forEach((r, i) => {
      if (r && r.detected && r.detected !== "und") votes[r.detected] = (votes[r.detected] || 0) + (1 + i) * Math.min(texts[i].length, 500);
    });
    const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    const language = best ? best[0] : settings.fallbackLanguage;
    if (key) lastDetected.set(key, language);
    return { language, source: best ? "detected" : "fallback" };
  }

  async function gmailRefreshBadges() {
    const keepButton = button, keepBadge = badge, keepCompose = activeCompose;
    for (const wrap of document.querySelectorAll(".sf-wrap.sf-gmail")) {
      if (!wrap._sfRoot || !document.contains(wrap._sfRoot)) continue;
      activate(wrap);
      const key = chatKey();
      if (key && disabledChats[key]) { updateBadge(""); continue; }
      try { const { language } = await gmailLanguage(wrap._sfRoot); activate(wrap); updateBadge(language); } catch (_) { updateBadge(""); }
    }
    button = keepButton; badge = keepBadge; activeCompose = keepCompose;
  }

  // Pieces of the body to translate. A block made only of text and line breaks is translated
  // as a whole (better quality); anything with inline formatting is translated text node by
  // text node, so bold, links and colours stay exactly where they were.
  function gmailUnits(body) {
    const units = [];
    const plainBlock = (el) => /^(DIV|P|LI|H[1-6])$/.test(el.tagName) && el.childNodes.length &&
      Array.from(el.childNodes).every((n) => n.nodeType === 3 || (n.nodeType === 1 && n.tagName === "BR"));
    const walk = (el) => {
      for (const n of Array.from(el.childNodes)) {
        if (n.nodeType === 3) { if (/\p{L}/u.test(n.data)) units.push({ node: n, text: n.data }); continue; }
        if (n.nodeType !== 1 || n.matches(site.keep) || n.isContentEditable === false) continue;
        if (plainBlock(n)) {
          const text = Array.from(n.childNodes).map((x) => (x.nodeType === 3 ? x.data : "\n")).join("").replace(/\n$/, "");
          if (/\p{L}/u.test(text)) units.push({ block: n, text, trailingBr: n.lastChild && n.lastChild.nodeName === "BR" });
          continue;
        }
        walk(n);
      }
    };
    walk(body);
    return units;
  }

  async function gmailTranslate(root) {
    if (!root || busy) return;
    const body = root.querySelector(site.body);
    if (!body) return;
    const units = gmailUnits(body);
    const subject = root.querySelector(site.subject);
    const translateSubject = subject && !gmailIsReply(root) && /\p{L}/u.test(subject.value || "");
    if (!units.length && !translateSubject) { toast("Type something to translate."); return; }
    busy = true; setBusy(true);
    try {
      const { language } = await gmailLanguage(root);
      updateBadge(language);
      const texts = units.map((u) => u.text.trim());
      if (translateSubject) texts.push(subject.value.trim());
      const results = await askBackground({ type: "translateMany", texts, target: language }).then((r) => r.results);
      const detected = (results.find((r) => r && r.detected) || {}).detected;
      if (detected && sfSameLanguage(detected, language) && results.every((r, i) => !r || normalize(r.translated) === normalize(texts[i]))) {
        toast(`Already in ${sfLanguageName(language)}.`);
        return;
      }
      gmailUndoState.set(root, { html: body.innerHTML, subject: subject ? subject.value : null });
      units.forEach((u, i) => {
        const r = results[i];
        if (!r || !r.translated) return;
        const lead = u.text.match(/^\s*/)[0], trail = u.text.match(/\s*$/)[0];
        if (u.node) { u.node.data = lead + r.translated + trail; return; }
        const frag = document.createDocumentFragment();
        r.translated.split("\n").forEach((line, k) => {
          if (k) frag.appendChild(document.createElement("br"));
          frag.appendChild(document.createTextNode(line));
        });
        if (u.trailingBr) frag.appendChild(document.createElement("br"));
        u.block.replaceChildren(frag);
      });
      if (translateSubject && results[units.length] && results[units.length].translated) {
        subject.value = results[units.length].translated;
        subject.dispatchEvent(new Event("input", { bubbles: true }));
        subject.dispatchEvent(new Event("change", { bubbles: true }));
      }
      body.dispatchEvent(new Event("input", { bubbles: true }));
      toast(`Translated from ${sfLanguageName(detected)} to ${sfLanguageName(language)}.`, true);
    } catch (e) {
      toast("Translation failed: " + e.message);
    } finally {
      busy = false; setBusy(false);
    }
  }

  function gmailUndo() {
    const root = activeCompose;
    const state = root && gmailUndoState.get(root);
    if (!state) return;
    const body = root.querySelector(site.body);
    if (body) { body.innerHTML = state.html; body.dispatchEvent(new Event("input", { bubbles: true })); }
    const subject = root.querySelector(site.subject);
    if (subject && state.subject !== null) { subject.value = state.subject; subject.dispatchEvent(new Event("input", { bubbles: true })); }
    gmailUndoState.delete(root);
    hideToast();
  }

  // ---------- Diagnostics (counts only, never message text) ----------
  function diagnostics() {
    const count = (sel) => { try { return document.querySelectorAll(sel).length; } catch (_) { return -1; } };
    const msgs = collectMessages();
    return {
      extension: chrome.runtime.getManifest().version,
      site: site.name,
      url: location.origin + location.pathname.replace(/\d+/g, "N"),
      enabled: settings.enabled !== false,
      activeInChat: isActiveHere(),
      chatTitleFound: !!chatKey(),
      inputFound: !!inputBox(),
      composerFound: !!composer(),
      buttonShown: !!document.querySelector(".sf-wrap"),
      messagesWithText: msgs.length,
      receivedMessages: msgs.filter((m) => m.incoming).length,
      translationsShown: count(".sf-incoming"),
      myLanguage: settings.myLanguage,
      translateIncoming: incomingOn(),
      detectedLanguage: lastDetected.get(chatKey()) || null,
      lastError: analysisError,
      dom: site.gmail ? {
        bodies: count(site.body), toolbarRows: count(site.toolbarRow), sendCells: count(site.sendCell),
        subjects: count(site.subject), recipients: count(site.recipients), threadMessages: count(site.threadMessages),
        threadSubject: count(site.threadSubject), buttons: count(".sf-wrap")
      } : site === SITES.whatsapp ? {
        main: count("#main"), rows: count('#main [role="row"]'), convMsg: count('#main [data-testid^="conv-msg-"]'),
        dataId: count("#main [data-id]"), dataIdOld: count('#main [data-id^="false_"], #main [data-id^="true_"]'),
        messageIn: count("#main .message-in"), messageOut: count("#main .message-out"),
        selectableText: count("#main span.selectable-text"), testidSelectable: count('#main [data-testid="selectable-text"]'),
        prePlain: count("#main [data-pre-plain-text]"), headerTitle: count('#main [data-testid="conversation-info-header-chat-title"]'),
        tailIn: count('#main [data-icon="tail-in"]'), tailOut: count('#main [data-icon="tail-out"]')
      } : {
        incoming: count(site.incoming), text: count(site.messageText)
      }
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (msg && msg.type === "diagnostics") { respond(diagnostics()); return false; }
    return false;
  });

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
      activate(wrap);
      if (!isActiveHere()) { toast(`Translator is off ${site.gmail ? "for this conversation" : "in this chat"}. Right-click to turn it on.`); return; }
      if (site.gmail) gmailTranslate(activeCompose); else translateInput();
    });
    button.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); activate(wrap); toggleMenu(); });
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

  // Several buttons can exist (one per Gmail compose window): the one in use becomes "active".
  function activate(wrap) {
    button = wrap.querySelector(".sf-button");
    badge = wrap.querySelector(".sf-badge");
    if (site.gmail) activeCompose = wrap._sfRoot || null;
  }

  function ensureButton() {
    if (settings.enabled === false) {
      document.querySelectorAll(".sf-wrap").forEach((n) => n.remove());
      closeMenu(); hideToast();
      return;
    }
    if (site.gmail) { gmailEnsureButtons(); return; }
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
    if (site.gmail) { clearTimeout(refreshTimer); refreshTimer = setTimeout(gmailRefreshBadges, 400); return; }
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
    const detected = lastDetected.get(key);
    const options = [["", "Automatic" + (detected ? ` (detected: ${sfLanguageName(detected)})` : "")]].concat(SF_LANGUAGES);
    menu.innerHTML =
      (key ? `<button type="button" data-toggle="1" class="sf-menu-toggle">${off ? `Turn on translator ${site.gmail ? "for this conversation" : "in this chat"}` : `Turn off translator ${site.gmail ? "for this conversation" : "in this chat"}`}</button>` +
        (off || site.gmail ? "" : `<button type="button" data-auto="1" class="sf-menu-toggle sf-check${autoOnEnter() ? " sf-checked" : ""}">Auto-translate on Enter</button>` +
          `<button type="button" data-incoming="1" class="sf-menu-toggle sf-check${incomingOn() ? " sf-checked" : ""}">Translate messages</button>`) +
        "<hr>" : "") +
      `<div class="sf-menu-title">Language for ${key ? "“" + escapeHtml(chatName()) + "”" : "this chat"}</div>` +
      (site.gmail && !key ? '<div class="sf-menu-title">Add a recipient to remember the language per contact</div>' : "") +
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
      if (site.gmail) {
        // Gmail changes its page constantly: only re-check languages when a compose window,
        // its recipient or the open conversation changed.
        const sig = Array.from(document.querySelectorAll(".sf-wrap.sf-gmail"))
          .map((w) => gmailKey(w._sfRoot)).join("|") + "#" + document.querySelectorAll(site.threadMessages).length;
        if (sig !== gmailSignature) { gmailSignature = sig; refreshButton(); }
        return;
      }
      const k = chatKey();
      if (k !== currentChat) { currentChat = k; last = null; pausedUntil = 0; closeMenu(); }
      refreshButton(); // re-check the chat language: cheap, results are cached per message
      scheduleIncoming();
    }, 250);
  }).observe(document.body, { childList: true, subtree: true });
  ensureButton();
})();
