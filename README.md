<p align="center"><img src="docs/icon.png" width="96" alt=""></p>

# Centauri Speak Flow

A Chrome extension that adds a translate button to the message box of **WhatsApp Web**, **Telegram Web** and **Discord**.
Type in your own language, press the button (or Alt+T) and your text is translated into the language of the
conversation, detected automatically from the messages the other person sends you. The translation stays in the
message box so you can review it before sending.

It also works the other way: the last 15 messages you receive in each chat show their translation into your
language right under the original, inside the same message bubble.

Built to talk with customers and suppliers in other countries without leaving the chat.

## Supported sites

| Site | Address |
| --- | --- |
| WhatsApp Web | `https://web.whatsapp.com` |
| Telegram Web (both the K and A clients) | `https://web.telegram.org/k/`, `https://web.telegram.org/a/` |
| Discord (browser) | `https://discord.com/channels/...` |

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
- **Received messages**: each of the last 15 received messages in the open chat gets its translation into your
  language under the original text, inside the same bubble, with a small "French → Spanish" label. Messages already
  in your language are left alone, and each text is translated only once per page load.
- **Right-click the button** to:
  - pin a language for that chat (useful in groups or with contacts who write in several languages); "Automatic" goes back to detection;
  - turn the translator off (or back on) for that chat only.
  - turn **Translate received messages** on or off for that chat only, overriding the global setting;
  - turn **Auto-translate on Enter** on or off for that chat only, overriding the global setting. When it is on,
    an orange dot shows on the button.
- **The extension icon** in the Chrome toolbar opens the settings:
  - *Translator on*: master switch. When off, the button disappears and nothing is translated, neither with Alt+T nor on Enter.
  - *My language*: the language received messages are translated into (your browser language by default).
  - *Translate received messages*: shows translations under received messages. On by default.
  - *Language when no messages were received yet*: used for new chats (English by default).
  - *Translate automatically on Enter*: translates and sends in one step, without review. Off by default.
  - *Translation service*: Google Translate (free, no key) or DeepL (your own API key, better quality).
  - The list of chats with their own settings (pinned language, translator off, auto-translate on Enter, received-message translation), so you can reset them.

<img src="docs/received-translation.png" width="560" alt="Received messages with their translation under the original">

<img src="docs/settings.png" width="300" alt="Extension settings">

## How the language is detected

The extension reads the last 12 messages **received** in the open chat and asks the translation service which
language they are in. The result is cached and only checked again when new messages arrive. Discord does not mark
which messages are yours, so the extension skips any text it wrote itself. If what you typed is already in the
target language, it is left untouched.

## Privacy

The text you translate is sent to the service you chose: Google Translate or DeepL. The latest received messages
are sent too: to detect the language of the chat and, when *Translate received messages* is on, to translate up to
the last 15 of them into your language. Turn that option off (globally or per chat) if a chat must not leave
WhatsApp, Telegram or Discord. Nothing goes to any other server. Settings are stored in Chrome; the DeepL key is
stored on this computer only and is not synced.

## Limitations

- The public Google Translate endpoint has no service agreement. Heavy use from the same connection can be
  rate limited for a while; the extension tells you when that happens. For heavy or team use, use DeepL (the free
  key gives 500,000 characters per month).
- WhatsApp, Telegram and Discord change their HTML often. If the button stops appearing or cannot write the text,
  all selectors are together in the `SITES` object at the top of `extension/content.js`. If the translation cannot
  be written into the message box, it is copied to the clipboard instead.
- Translations of received messages are only added to the last 15 messages and only while the chat is open; they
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
