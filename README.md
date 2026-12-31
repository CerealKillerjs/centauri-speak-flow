# Centauri Speak Flow

[![Version](https://img.shields.io/github/v/release/CerealKillerjs/centauri-speak-flow?label=version)](https://github.com/CerealKillerjs/centauri-speak-flow/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/CerealKillerjs/centauri-speak-flow/total)](https://github.com/CerealKillerjs/centauri-speak-flow/releases)
[![MIT licence](https://img.shields.io/badge/licence-MIT-green)](LICENSE)
![Chrome and Edge](https://img.shields.io/badge/Chrome%20%7C%20Edge-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
[![Contributions welcome](https://img.shields.io/badge/contributions-welcome-brightgreen)](#contributing)

![WhatsApp Web](https://img.shields.io/badge/WhatsApp%20Web-supported-25D366)
![Telegram Web](https://img.shields.io/badge/Telegram%20Web-supported-26A5E4)
![Discord](https://img.shields.io/badge/Discord-supported-5865F2)
![Gmail](https://img.shields.io/badge/Gmail-supported-EA4335)
![No dependencies](https://img.shields.io/badge/dependencies-none-lightgrey)
[![Google Translate](https://img.shields.io/badge/Google%20Translate-free-4285F4)](https://translate.google.com/)
[![DeepL API](https://img.shields.io/badge/DeepL%20API-optional-0F2B46)](https://www.deepl.com/pro-api)

**Write in your language, send it in theirs, and follow the whole conversation in yours, right inside WhatsApp, Telegram, Discord and Gmail.**

**1. Type in your language**

![A chat in French with a reply being typed in Spanish and the translate button next to the message box](docs/write.png)

**2. Press the button (or `Alt+T`) and it is in the language of the chat**

![The same reply translated into French, with a notice offering to undo it](docs/translate.png)

**3. Every message shows its translation into your language**

![The French messages of the chat, each with its Spanish translation inside the same bubble](docs/conversation.png)

*Demo page made for this README, with real translations from Google Translate.*

## What it does

Talking with customers and suppliers in other countries usually means copying text into a translator and back. Centauri Speak Flow puts the translator where you write.

It adds a small button next to the message box. The badge on it shows the language of the conversation, detected from the messages the other person sends you. Then:

- **Translate what you write:** your text is replaced by its translation in the message box, so you can read it before sending. One click on **Undo** brings your original back.
- **Translate the conversation:** the last 15 messages of the chat, received and your own, show their translation into your language under the original, inside the same bubble.
- **Gmail too:** every compose window gets the button next to **Send**, and translates the body and the subject without touching your signature, the quoted email or the formatting.

It translates between the languages offered by Google Translate, or by DeepL if you add your own API key.

## Install

### Chrome and Edge

1. Download the `.zip` file from the [latest release](https://github.com/CerealKillerjs/centauri-speak-flow/releases/latest) and unzip it in a folder you will keep.
2. Open `chrome://extensions` (in Edge, `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder, the one that contains `manifest.json`.
4. Reload WhatsApp Web, Telegram Web, Discord or Gmail. The button appears next to the message box.

It works the same in Brave, Opera, Vivaldi and other Chromium-based browsers. Firefox is not supported.

The Discord desktop app is not a browser, so extensions don't run there: open Discord in your browser instead.

| Site | Address |
|---|---|
| WhatsApp Web | `https://web.whatsapp.com` |
| Telegram Web, both clients | `https://web.telegram.org/k/` and `https://web.telegram.org/a/` |
| Discord | `https://discord.com/channels/...` |
| Gmail: new messages, replies and forwards | `https://mail.google.com` |

### Updates

The extension is not on the Chrome Web Store yet, so it doesn't update by itself. Watch the repository's releases (**Watch → Custom → Releases**) to be told when there is a new version. Download its `.zip`, replace the files in your folder, and click the reload button of the extension in `chrome://extensions`. Your settings are kept.

## Use

| Action | What it does |
|---|---|
| Click the button, or `Alt+T` in the message box | Translate what you typed into the language of the chat |
| **Undo** in the notice | Bring back your original text |
| Right-click the button | Choose the language of this chat, or go back to *Automatic* |
| Right-click → *Turn off translator in this chat* | Remove the translator from this chat only |
| Right-click → *Translate messages* | Show or hide the translations under the messages of this chat |
| Right-click → *Auto-translate on Enter* | Translate and send in one step in this chat |

The badge tells you what will happen: **green** is the detected language, **purple** a language you chose, grey **OFF** a chat where the translator is off, and an **orange dot** means `Enter` translates before sending.

Click the extension icon in the toolbar for the settings:

| Setting | Default |
|---|---|
| *Translator on*: master switch for every site | On |
| *My language*: what messages are translated into | Your browser's language |
| *Translate messages*: translations under the last 15 messages | On |
| *Language when no messages were received yet*: for new chats | English |
| *Translate automatically on Enter*: translate and send in one step | Off |
| *Translation service*: Google Translate, or DeepL with your API key | Google Translate |

The same window lists the chats with their own settings, so you can reset them, and has a **Copy diagnostics** button for when something doesn't work (see [Contributing](#contributing)).

### Gmail

- **Replies and forwards:** the language is detected from the emails of the conversation.
- **New emails:** there is nothing to detect yet, so the badge shows the default language. Right-click to choose one: it is remembered for that recipient (the first address in *To*), and the next email to them already uses it.
- The subject is translated only in new emails. Your signature, the quoted email and the formatting stay as they are. Lines with bold text or a link in the middle of a sentence are translated piece by piece to keep that formatting, so they can read less naturally.
- Gmail sends with `Ctrl+Enter`, so *Translate automatically on Enter* doesn't apply, and the emails in your inbox are not translated.

## How it works

```mermaid
flowchart LR
    A[Open chat] --> B[Read the last messages] --> C[Translate them in one request] --> D[Each message votes for its language] --> E[Badge shows the chat language]
    C --> F[Translations shown under the messages]
    G[Your text] -->|Button or Alt+T| H[Translate into the chat language] --> I[Replace it in the message box]
```

1. **Read the messages.** The extension finds the messages of the open chat in the page and tells yours from the ones you received. Each site has its own rules, kept together in `extension/content.js`. On WhatsApp it understands both the current layout and the previous one.
2. **Translate them in one go.** The last messages are sent in a single request, which returns each translation and the language each message was written in. Every text is translated only once per page load.
3. **Choose the chat language.** Each of the last 12 received messages votes for its language. Longer and more recent messages weigh more, so a short "ok" doesn't decide it. Your own messages don't vote. The vote runs again when you change chat or a new message arrives.
4. **Translate what you write.** Your text goes to the translator with the chat language as target, and the result is written into the message box in a way the site's editor accepts (Lexical on WhatsApp, Slate on Discord, Telegram's own editor, Gmail's compose box). If that fails, the translation is copied to the clipboard instead.

## Privacy

- The text you translate is sent to the service you chose, Google Translate or DeepL, and nowhere else.
- To detect the chat language, the latest received messages are sent too. With *Translate messages* on, up to the last 15 messages of the open chat, received and your own, are sent to be translated. In Gmail, the emails of the conversation you are replying to are sent to detect their language. Turn *Translate messages* off, globally or for one chat, if a conversation must not leave the site.
- Translations are kept in memory while the page is open and never saved.
- Settings are stored by Chrome and synced with your Google account if you use Chrome sync. The DeepL key is stored on this computer only.
- **Copy diagnostics** only counts page elements. It never copies the text of a message.

Without a DeepL key, translation uses Google Translate web endpoints that are not an official API, so they could change or limit requests at any time. If Google limits your connection, the extension tells you; a free DeepL key (500,000 characters a month) avoids it. This project is not affiliated with Google, DeepL, WhatsApp, Meta, Telegram or Discord.

## Run from source

There is nothing to build: the extension is plain JavaScript with no dependencies.

```
git clone https://github.com/CerealKillerjs/centauri-speak-flow.git
```

Then load the `extension` folder as in [Install](#install), instead of the release folder. After changing a file, click the reload button of the extension in `chrome://extensions` and reload the page.

| File | Contents |
|---|---|
| `extension/manifest.json` | Extension definition (Manifest V3) |
| `extension/content.js` | Button, message reading, language detection and text replacement on each site |
| `extension/content.css` | Styles of the button, menu, notices and translations |
| `extension/background.js` | Requests to Google Translate and DeepL |
| `extension/popup.html`, `extension/popup.js` | Settings window |
| `extension/languages.js` | Language list |
| `docs/` | Images for this README |

## Contributing

Contributions are welcome, and you don't need to write code to help.

**Report a problem.** WhatsApp, Telegram, Discord and Gmail change their pages often, and that is the most likely reason for the button or the translations to stop working. [Open an issue](https://github.com/CerealKillerjs/centauri-speak-flow/issues/new) with the site, your browser and its version, the steps to reproduce it and what you expected. Open the chat where it fails, click the extension icon, press **Copy diagnostics** and paste the report: it tells which parts of the page the extension can't find, and contains no message text. Issues are public, so check that screenshots show nothing private.

**Send a change.**

1. For anything large, open an issue first so we can agree on the approach.
2. Fork the repository and create a branch from `main`.
3. Make one focused change. Code, comments and interface are in English.
4. Load the extension unpacked and try it on the site you changed. If you touched `content.js`, check the other sites still work too.
5. Open a pull request that explains what changed and why.

**Good places to start:**

- Translate the interface into other languages.
- Support more sites, such as Slack, Microsoft Teams or Messenger.
- Translate the emails in the Gmail inbox, not only the compose window.
- Keep bold text and links when a whole sentence is translated in Gmail.
- Publish it on the Chrome Web Store.

## Licence

Centauri Speak Flow is released under the [MIT licence](LICENSE): you can use, change and share it, as long as you keep the copyright notice. Contributions are accepted under the same licence.

The components below keep their own licences.

### Third-party components

| Component | Licence |
|---|---|
| "Translate" icon from Google Material Icons, used in the button | Apache-2.0 |
| Google Translate and DeepL | Online services, used under their own terms |
