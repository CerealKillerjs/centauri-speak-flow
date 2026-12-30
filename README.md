<p align="center"><img src="docs/icon.png" width="96" alt=""></p>

# Centauri Speak Flow

A Chrome extension that adds a translate button to the message box of **WhatsApp Web**, **Telegram Web** and **Discord**,
and to the compose window of **Gmail**.
Type in your own language, press the button (or Alt+T) and your text is translated into the language of the
conversation, detected automatically from the messages the other person sends you. The translation stays in the
message box so you can review it before sending.

It also works the other way: the last 15 messages of each chat, received and your own, show their translation into
your language right under the original, inside the same message bubble, so you never lose the thread of the
conversation.

Built to talk with customers and suppliers in other countries without leaving the chat.

## Supported sites

| Site | Address |
| --- | --- |
| WhatsApp Web | `https://web.whatsapp.com` |
| Telegram Web (both the K and A clients) | `https://web.telegram.org/k/`, `https://web.telegram.org/a/` |
| Discord (browser) | `https://discord.com/channels/...` |
| Gmail (compose, reply and forward) | `https://mail.google.com` |

The Discord desktop app is not a browser, so extensions do not run there. Use Discord in Chrome.

## Installation (developer mode)

1. Download this repository (**Code → Download ZIP**, or `git clone`) and unzip it in a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension` folder (the one that contains `manifest.json`).
4. Reload WhatsApp Web, Telegram Web or Discord. The translate button appears next to the message box.

It works the same in Edge (`edge://extensions`) and other Chromium-based browsers.

## Usage

- **Click the button** or press **Alt+T** to translate what you typed. A notice with **Undo** lets you go back to your original text.
- **The badge on the button** (FR, EN, DE…) is the language the current chat will be translated to. Green means detected, purple means pinned by hand, grey "OFF" means the translator is off in that chat. An orange dot means Enter translates before sending.
- **Chat messages**: each of the last 15 messages in the open chat (received and your own) gets its translation into
  your language under the original text, inside the same bubble, with a small "French → Spanish" label. Messages
  already in your language are left alone, and each text is translated only once per page load. Only received
  messages are used to detect the chat language.
- **Right-click the button** to:
  - pin a language for that chat (useful in groups or with contacts who write in several languages); "Automatic" goes back to detection;
  - turn the translator off (or back on) for that chat only.
  - turn **Translate messages** on or off for that chat only, overriding the global setting;
  - turn **Auto-translate on Enter** on or off for that chat only, overriding the global setting. When it is on,
    an orange dot shows on the button.
- **The extension icon** in the Chrome toolbar opens the settings:
  - *Translator on*: master switch. When off, the button disappears and nothing is translated, neither with Alt+T nor on Enter.
  - *My language*: the language chat messages are translated into (your browser language by default).
  - *Translate messages*: shows translations under the last 15 messages of each chat. On by default.
  - *Language when no messages were received yet*: used for new chats (English by default).
  - *Translate automatically on Enter*: translates and sends in one step, without review. Off by default.
  - *Translation service*: Google Translate (free, no key) or DeepL (your own API key, better quality).
  - The list of chats with their own settings (pinned language, translator off, auto-translate on Enter, message translation), so you can reset them.

<img src="docs/received-translation.png" width="560" alt="Received messages with their translation under the original">

<img src="docs/settings.png" width="300" alt="Extension settings">

## Gmail

Every compose window (new message, reply, forward, several at once) gets the translate button in its bottom bar,
right after **Send**. Click it, or press Alt+T in the message body, and the email is translated before you send it.
**Undo** brings back your original text.

- **What is translated**: the body and, for new emails, the subject. Your signature, the quoted email and any
  formatting (bold, links, colours, line breaks) are left as they are. Lines with formatting in the middle of a
  sentence are translated piece by piece to keep that formatting, so they can read less naturally.
- **Target language**:
  - **Replies and forwards**: detected from the emails of the conversation you are answering.
  - **New emails**: there is nothing to detect yet, so the badge shows the default language. Right-click the button
    to choose one; it is remembered for that recipient (the first address in "To"), so the next email to them
    already uses it.
- Gmail sends with Ctrl+Enter, so "Translate automatically on Enter" does not apply here, and emails in your inbox
  are not translated.

## How the language is detected

Each of the last 12 messages **received** in the open chat is sent (in a single batch request) to the translation
service, which returns its translation into your language and the language it was written in. Every message then
votes for its language; longer and more recent messages weigh more, so a short "ok" or an old message does not
decide it. The same results are used for the translations shown under received messages, so detection costs no
extra requests, and each text is analysed only once per page load. The language is checked again whenever the chat
changes or new messages arrive. If what you typed is already in the target language, it is left untouched.

Discord does not mark which messages are yours, so the extension skips any text it wrote itself. On WhatsApp,
your own messages are recognised from the page (old and Dec 2026 layouts, and as a last resort by bubble position).

## Troubleshooting

If the button appears but the language or the received-message translations look wrong, open the chat, click the
extension icon and press **Copy diagnostics**. The report lists how many page elements the extension finds
(messages, received messages, chat title, translations shown, last error). It never includes message text. Open an
issue with it, or paste it to whoever maintains your copy.

## Privacy

The text you translate is sent to the service you chose: Google Translate or DeepL. Chat messages are sent too: the
latest received ones to detect the language of the chat and, when *Translate messages* is on, up to the last 15
messages (received and your own) to translate them into your language. In Gmail, the emails of the conversation
you are replying to are sent to detect their language. Turn that option off (globally or per chat) if a chat must not leave
WhatsApp, Telegram or Discord. Nothing goes to any other server. Settings are stored in Chrome; the DeepL key is
stored on this computer only and is not synced.

## Limitations

- The public Google Translate endpoint has no service agreement. Heavy use from the same connection can be
  rate limited for a while; the extension tells you when that happens. For heavy or team use, use DeepL (the free
  key gives 500,000 characters per month).
- WhatsApp, Telegram and Discord change their HTML often. If the button stops appearing or cannot write the text,
  all selectors are together in the `SITES` object at the top of `extension/content.js`. If the translation cannot
  be written into the message box, it is copied to the clipboard instead.
- Message translations are only added to the last 15 messages and only while the chat is open; they
  are not stored. Each new chat you open costs up to 15 translation requests, which counts toward Google's limit or
  your DeepL quota.

## Files

Everything lives in the `extension/` folder:

- `manifest.json`: extension definition (Manifest V3).
- `content.js`, `content.css`: the button, language detection and text replacement on each site.
- `background.js`: requests to Google Translate and DeepL.
- `popup.html`, `popup.js`: settings window.
- `languages.js`: language list.

## License

[MIT](LICENSE). Independent project, not affiliated with WhatsApp, Meta, Telegram or Discord.
