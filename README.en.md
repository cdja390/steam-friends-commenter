# Steam Friends Commenter (Steam 好友批量留言助手)

[简体中文](README.md) · **English**

[![CI Tests](https://github.com/cdja390/steam-friends-commenter/actions/workflows/test.yml/badge.svg)](https://github.com/cdja390/steam-friends-commenter/actions/workflows/test.yml)
[![Version](https://img.shields.io/badge/version-3.5.2-66c0f4.svg)](https://github.com/cdja390/steam-friends-commenter/releases/tag/v3.5.2)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/cdja390/steam-friends-commenter/blob/main/LICENSE)
[![Greasy Fork](https://img.shields.io/badge/Greasy%20Fork-%23609472-670000.svg)](https://greasyfork.org/zh-CN/scripts/609472-steam-%E5%A5%BD%E5%8F%8B%E6%89%B9%E9%87%8F%E7%95%99%E8%A8%80%E5%8A%A9%E6%89%8B)

## [Open the setup guide and choose how to launch](https://cdja390.github.io/steam-friends-commenter/?lang=en)

Sign in to Steam in a desktop browser and open [your friends list](https://steamcommunity.com/my/friends/). All three methods run the same script, so choose just one. You don't need to install Node.js or configure an API key.

| What you want to do | Open the instructions | After refreshing your friends list |
| --- | --- | --- |
| Try it once without installing an extension | [F12 · Copy the code in one click](https://cdja390.github.io/steam-friends-commenter/?lang=en#console) | Run the code again |
| Launch it with a click whenever you need it | [Bookmark · Drag it to the bookmarks bar or copy the URL](https://cdja390.github.io/steam-friends-commenter/?lang=en#bookmark) | Click the bookmark again |
| Use it every time you open the page | [Userscript · Install or copy the link](https://cdja390.github.io/steam-friends-commenter/?lang=en#userscript) | The panel loads automatically |

**Launching the script never sends a comment automatically.** The first time you use it, select just one friend and check both the preview and the recipient. Your browser saves drafts, sending history, and exclusions in site storage for Steam Community.

[Detailed instructions](#three-ways-to-launch) · [Screenshots](#screenshots) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/cdja390/steam-friends-commenter/issues)

Steam Friends Commenter is an open-source, MIT-licensed userscript for Tampermonkey and Violentmonkey. It lets you post profile comments in batches from your Steam friends list **strictly for friendly greetings among Steam friends**. It **prevents duplicate posts, keeps accounts separate, and uses a cross-tab lock to run one batch at a time**. It also makes **everyday friend selection quick and easy**.

> **⚠️ Intended use** — This script is **only for everyday greetings and good wishes among friends. Spam, advertising, harassment, flooding, phishing, fraud, and any illegal use are strictly prohibited.** See [DISCLAIMER.md](https://github.com/cdja390/steam-friends-commenter/blob/main/DISCLAIMER.md).

> **At a glance** — Each account has its own storage. Web Locks or IndexedDB coordinate work across tabs, and safeguards prevent duplicate posts when delivery is uncertain. You can check comment boards before batch sends and individual or batch retries, verify pending receipts in one click, personalize greetings with `{name}`, follow live progress and an ETA countdown, and enable a cooldown for rate-limited posts. **Spam, abuse, and illegal use are strictly prohibited** (see [DISCLAIMER.md](https://github.com/cdja390/steam-friends-commenter/blob/main/DISCLAIMER.md)).

---

## Key features

* **Separate accounts and migration from earlier versions**
  * The script stores your current selection, completed posts, failures, pending receipts, exclusions, known friends, selection presets, and comment draft separately for each signed-in Steam account in `localStorage`. All accounts share the posting interval, interface preferences, and message templates.
  * The first time the script finds data from a single-account version, it asks which account owns the data. This keeps old lists from ending up in a new account by mistake.
* **Duplicate prevention and cross-tab locking**
  * Within the same browser, `navigator.locks` (or an `IndexedDB` upgrade connection as a fallback) lets only one batch send, verify, or modify data at a time for each account. Sending and verification hold the lock from the start until the queue finishes cleanup. Tabs use `storage` events to keep selections and statuses in sync in real time.
  * Before dispatch, the script saves a checksum of the actual comment text and a timestamp for each account and friend (`fp_receipt:<account>:<id>`). It continues to track friends with requests in flight under `fp_inflight:<account>`. If either write fails, sending pauses. The checksum record contains no original text and is never included in the failure JSON export.
  * If the page is interrupted or Steam's response leaves delivery uncertain, the friend is marked “Pending verification.” Normal sends and default batch retries skip these friends. If Steam explicitly rejects a manual retry, the earlier pending record stays in place.
  * The queue pauses automatically after two consecutive unclear receipts or two consecutive server rejections the script cannot identify. The log offers three inline actions for opening the comment board, confirming delivery, or retrying one comment — **`[打开留言区]` `[确认已送达]` `[单条补发]`**.
* **Safe defaults and safeguards against accidental actions**
  * On a fresh install, **the selection starts empty and Steam's management mode stays closed unless you open it**. To start selecting friends, click “Select All,” “Online Only,” or “Invert” in the panel, or “Manage Friends” on Steam. To select everyone automatically when the page opens with an empty selection, enable “Auto-select all on empty open” in the presets and maintenance drawer (方案与维护).
  * The script hides high-risk management buttons (`block` / `unblock` / `add_broadcast_moderator`). Steam's native remove-friend action (`ExecFriendAction('remove')`) always requires a second confirmation and is blocked while sending.
* **Interface languages and Steam responses**
  * **Bilingual interface (Simplified Chinese / English)** — The script detects the Steam page language from `<html lang>` or the `Steam_Language` cookie and defaults to Simplified Chinese if neither is available. Switch languages instantly using the top-right dropdown (`自动 (中/EN)` / `简体中文` / `English`). The preference is global and syncs across tabs. Your draft and log survive the switch.
  * **Records in either language** — The script recognizes pending verification, HTTP 429 rate limits, and comments-disabled errors in both Chinese and English records. Changing the interface language leaves the existing failure list and duplicate prevention logic intact.
  * **Traditional Chinese (zh-TW) responses** — The script also recognizes phrases such as `不允許…新增留言`, `此帳戶的設定不允許`, `該用戶的個人資料`, `過於頻繁`, `無法再次張貼`, and `請先登入` / `登入已過期`. Automatic interface language detection still selects only Simplified Chinese or English.
* **3.4.0 Friend profiles and personalized messages**
  * Click ✎ in the bottom-right corner of a friend card to add a private note, public salutation, tags, or a custom message for that friend. Private notes appear only in local views and searches and are never sent. `{name}` uses the friend's public Steam nickname. `{alias}` uses your public salutation for that friend or their public nickname. With `{alias|朋友}`, the final fallback is “朋友” (“friend”).
  * For each friend, the script first looks for a custom message, then the highest-priority valid template for a matching tag, then the global draft. The preview identifies the message source and shows a separate private note summary beside the friend's name. If you edit the draft while sending, the preview updates after the batch finishes. Combine status, tag, and keyword filters to narrow the visible list.
  * Use the presets and maintenance drawer to manage tag bindings and priorities or export friend profiles, rules, and templates as a JSON backup. Backups include private notes. Imports merge into the current account, giving imported profiles precedence up to a combined total of 2500 entries. The script preserves the relative tag priorities from the backup and keeps existing templates with matching names. The import file limit is 5 MB. Each newly added template retains up to 5000 characters.
* **3.3.0 Comment board checks and one-click verification**
  * **Pre-send duplicate checks** are off by default. Choose to skip identical text or check for recent comments within 24 hours, 7 days, or 30 days. When enabled, the script reads the 6 most recent comments on each friend's profile and rechecks the recipient list after a successful read. Friends you have since deselected or excluded, or who no longer qualify, won't receive this comment. Requests already sent cannot be recalled.
  * With board checks enabled, **individual and batch retries** (the inline `[单条补发]` action, individual retries in the failure list, and “Retry All”) first read the latest 6 comments. For friends pending verification, the script checks the original dispatch record before looking for duplicates of the current draft. If it finds a comment you posted within 5 minutes after dispatch with a matching text checksum, it confirms delivery, clears the pending status, and skips the retry even if you changed the draft.
  * If only an older comment meets the current duplicate criteria, the script skips the retry and leaves the receipt pending. Board matches count toward the batch limit. The script leaves the remaining friends for the next batch without filling those slots. With board checks off, retries send directly.
  * **If a board check encounters a rate limit or an explicit session-expired response**, the script pauses immediately. It recognizes structured status codes and multilingual errors in fields such as `message`. It neither tries the profile HTML nor moves on to the next friend. Only other HTTP 200 responses with `success:false` trigger a fallback to the profile HTML. An expired session on the profile page also pauses the queue. Sign back in and handle pending items manually.
  * **Other board errors** — A `403` that explicitly denies commenting is recorded as “Comments disabled.” The script skips a friend on timeout, a `5xx` response, or an unrecognizable page structure. Two consecutive failures pause the queue. Some comments lack an identifiable author or timestamp, so pre-send checks may miss duplicates.
  * **One-click verification of pending receipts** reads only the latest 6 comments. The script checks the author, time, and text against dispatch records saved on this device within the last 30 days. It marks a comment complete only if you posted it within 5 minutes after dispatch and its checksum after collapsing whitespace matches the text actually sent. Editing the draft, switching templates, or drawing a different random alternative leaves the comparison unchanged.
  * **Manual verification** is appropriate for older or imported data without dispatch records, missing timestamps, comments outside the time window, and board checks that find no match. Open the friend's profile, check the comment and its timestamp, then confirm delivery (确认已送达) in the failure list. A device clock that is far off can also require manual verification.
* **3.2.0 Interface improvements**
  * **Collapsible mini bar** — Use “Collapse” or “Expand” on the right of the title bar to hide or show templates, message text, selection shortcuts, filters, preview, log, and drawers together. The title, status pill, language selector, and progress bar stay visible. This preference syncs across tabs. Click the status pill to expand the panel automatically.
  * **Batch limit** — The posting interval row includes a recipient limit (`不限` for unlimited / `1` / `10` / `20` / `30` / `50` / `100`). Choose `1` for a safe first test with one friend. Friends beyond the limit stay selected for the next batch. The interval hint, send confirmation, and final log entry all show how many remain.
  * **Card status filters** — Five pills (All / Pending / Selected / Failed / Hide excluded) control only which cards appear (`.fp-filter-hidden`). Selections, exclusions, and sending history stay intact.
  * **Randomized messages and pre-send previews** support alternatives such as `{A|B|C}`. The script treats `{name|朋友}` as a nickname placeholder. The preview lists up to 10 recipients and refreshes as you change the selection while idle. It shows a random sample. The script draws again at dispatch.
  * **Pause, resume, and desktop notifications** — Pause at any time while sending. The script keeps your progress and the cross-tab lock, waits for the in-flight response, and sends nothing further until you resume. Optional desktop notifications report the success count or the reason the queue stopped when the batch ends.
* **Everyday controls**
  * **New Round** clears this round's sent records and retryable failures in one click while **keeping the entire current selection, exclusions, pending receipts, and comments-disabled records**. If board checks use a 24-hour / 7-day / 30-day window, a dialog offers three choices — start a new round with the current settings, start a new round and switch to skipping identical text, or cancel. Esc cancels and Tab cycles through the buttons. Leaving the page or switching accounts while the dialog is open cancels the operation.
  * **Clear all selections** unticks everyone and keeps sent, failed, pending-verification, and comments-disabled records. Cleanup of stale selections (清理已失效) is available only after the list has fully loaded, when the number of friend cards on the page is at least the total Steam reports. The confirmation lists the friends whose entries will be removed. “Undo cleanup” in the log restores only the most recent cleanup of stale selections on the current page for the current account.
  * **New friend indicators** use the first fully loaded list to establish the known friends list. Existing friends loaded in stages won't be marked as new. On later visits, the script waits for the full list before selecting anyone on the basis that they might be new. Once the list is complete, it automatically selects only new friends who meet the usual criteria. Exclusions and manual choices still apply.
  * **Public nicknames and templates** use the public nickname from the friend card after removing Steam's private nickname. Names from old caches and failure JSON files appear only in local logs. They never populate `{name}`, `{alias}`, or re-exported failure files. If no public nickname is available, use `{name|朋友}` to specify a default salutation. The script reports storage failures when saving or deleting templates.
  * **Selection shortcuts and CSS-only card badges** let you select all, invert the visible selection, select only friends online or in-game, or add or remove all visible friends from the selection. A CSS badge in the corner of each card shows its status — `✓ 已发` (sent), `🚫 排除` (excluded), `⚠️ 待核实` (pending verification), `🔒 拒评` (comments disabled), or `❌ 失败` (failed).
  * **Draft protection and progress monitoring** include autosave with a 300ms debounce, a warning at the `1000`-character limit, `Ctrl/Cmd + Enter` to send, a progress bar, a countdown updated every second, and status updates in `document.title`. Two optional settings are off by default. One varies the interval randomly by ±20%. The other resumes sending after a 65-second cooldown when Steam rate-limits a post. This cooldown does not apply to rate limits during board checks.

---

## Three ways to launch

Open your own Steam Community friends list in a desktop browser and wait for it to load completely. Run only code you trust. Never share your password, cookies, or sign-in details with anyone.

### F12 without installation

1. Open the [console instructions](https://cdja390.github.io/steam-friends-commenter/?lang=en#console) and click the button to copy the console code.
2. Return to [your friends list](https://steamcommunity.com/my/friends/), press **F12**, and select **Console**. Paste the code into the input area, press Enter, and wait about two seconds.
3. If your browser displays a security warning, stop pasting and use the userscript method. If the copy button is unavailable, use GitHub's copy button at the top of the [source file](https://github.com/cdja390/steam-friends-commenter/blob/main/steam-friends-commenter.user.js).

### Bookmark shortcut

1. In Chrome or Edge, press **Ctrl + Shift + B** to show the bookmarks bar. Open the [bookmark instructions](https://cdja390.github.io/steam-friends-commenter/?lang=en#bookmark) and drag the Steam Friends Commenter bookmark (Steam 好友留言) to the bar.
2. If dragging is inconvenient, click the button to copy the full bookmark URL. Right-click the bookmarks bar, create a bookmark, paste the contents into its **URL** field, and save. Do not paste it into the browser address bar.
3. Return to [your friends list](https://steamcommunity.com/my/friends/) and click the saved bookmark. It contains the full script as it existed when you saved it. Save it again to update. If your browser truncates long bookmarks or restricts execution, use F12 or the userscript method.

### Automatically load with a userscript manager

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/). If the extension asks for userscript permissions, follow its instructions to enable them.
2. Open the [userscript instructions](https://cdja390.github.io/steam-friends-commenter/?lang=en#userscript), click the install button, and confirm in your manager. You can also copy the installation link and choose the manager's option to install from a URL. Disable any older version first.
3. Open or refresh [your friends list](https://steamcommunity.com/my/friends/). Check that the manager allows the script to run on Steam Community. To update, check for updates in the manager or revisit the installation page.

[Greasy Fork](https://greasyfork.org/zh-CN/scripts/609472) is an optional source. Check its release history for the version available there. The GitHub version uses the [script on the main branch](https://raw.githubusercontent.com/cdja390/steam-friends-commenter/main/steam-friends-commenter.user.js). Do not enable both sources at once.

### Once the panel appears

Click “Manage Friends” on Steam, select one friend, enter a comment, and check the preview. Click “Send to Selected Friends” and review the recipient count and message in the confirmation dialog. Sending starts only after you confirm. You can cancel if you're just trying it out. If you see “Pending verification,” check the friend's comment board first to avoid posting twice.

If the panel doesn't appear, check that you are on your own `/id/昵称/friends/` or `/profiles/17位SteamID/friends/` page (where `昵称` is your custom profile URL name and `17位SteamID` is your 17-digit SteamID). Make sure you're signed in on the website and site storage is allowed. Refresh the page and launch again using one method.

### Migrating from earlier versions (2.8.x / 2.9.0)
* The script deliberately retains the local storage keys `fp_selected_ids`, `fp_sent_ids`, `fp_failed_ids`, `fp_excluded_ids`, `fp_known_ids`, `fp_schemes`, `fp_delay_sec`, and others, along with the JSON export format. **Your existing records carry over automatically when the script loads.**
* This script has its own `@name` and `@namespace`. **Disable or uninstall the old script in your userscript manager before installing this one** to prevent both versions from injecting a panel.

---

## Before posting on Steam

1. **Before using the `{name}` placeholder and online filter for the first time**, select **1 friend with a private nickname**. Send a test comment or inspect the “First rendered preview” in the confirmation dialog. Before sending a batch, verify that the public nickname shown on the live page contains no private nickname.
2. **Failure imports and exports** retain the `steam-friends-poster-failed` format. Represent each 17-digit SteamID64 as a JSON string. The script skips numeric IDs to avoid precision loss. Imports preserve pending-verification warnings even if the error description is too long or the same friend appears multiple times.
3. **If you see a data corruption warning**, first back up the original value identified in the warning. Restore the affected account's sent, failed, or exclusion list from a reliable backup, refresh the page, and check the lists. Clearing this data outright could put friends you've already contacted or excluded back in the sending queue.

---

## Screenshots

These screenshots show a simulated friends page rendered by the project's built-in headless Chrome setup using only fictional demo data. The interface can follow Steam's language automatically or switch languages instantly.

| Simplified Chinese UI | English UI |
| :---: | :---: |
| ![Simplified Chinese UI](https://raw.githubusercontent.com/cdja390/steam-friends-commenter/main/docs/screenshots/panel-zh.png) | ![English UI](https://raw.githubusercontent.com/cdja390/steam-friends-commenter/main/docs/screenshots/panel-en.png) |

---

## Local testing

The project includes offline `jsdom` regression tests and isolated headless Chrome tests. All requests and responses are simulated throughout. The tests never contact Steam or post real comments.

```bash
npm install   # Install development dependencies jsdom, jquery, playwright-core (Node.js >= 20)
npm run check # Check syntax
npm test      # Run offline regression and user interaction tests (jsdom)
npm run test:chrome # Run headless Chrome tests (install Google Chrome / Chromium locally or set CHROME_PATH)
npm run test:all    # Run syntax checks, jsdom tests, and Chrome tests together
```

---

## Disclaimer & Acceptable Use

> Read [DISCLAIMER.md](https://github.com/cdja390/steam-friends-commenter/blob/main/DISCLAIMER.md) for the full terms in Chinese and English.

* **Strictly for friendly greetings among Steam friends only** — Use this script **only to exchange everyday greetings and holiday wishes with Steam friends through profile comments**.
* **Abuse and illegal use are strictly prohibited** — **Never** use the script for **spam, commercial advertising, driving traffic to commercial or gray-market operations, harassment, flooding, phishing, fraud, or distributing malicious links**, or for any purpose that **violates applicable laws, regulations, or platform rules**.
* **Platform rules and personal responsibility** — The [Steam Subscriber Agreement (SSA §4.C)](https://store.steampowered.com/agreement/#4) restricts unauthorized scripts and automated interactions. The [Steam Online Conduct rules](https://store.steampowered.com/online_conduct) also prohibit spam and flooding. This software is provided “as is.” It includes a posting interval of 4 seconds by default, adjustable from `1–120` seconds. Every round requires manual confirmation. Opening the page never sends comments automatically. **You alone are responsible** for any commenting restrictions, account bans, or legal consequences resulting from misuse, breach of agreement, or unlawful use.

---

## Acknowledgments and inspiration

* This open-source project is released under the **[MIT License](https://github.com/cdja390/steam-friends-commenter/blob/main/LICENSE)** by `QALAN`. Before publishing or redistributing it, verify that all included derivative or refactored code meets the applicable open-source licensing requirements.
* The original feature concept and early inspiration came from [Steam Community - Friends Poster (#26001)](https://greasyfork.org/en/scripts/26001-steam-community-friends-poster), published on Greasy Fork by **Royalgamer06 / Revadike**. The original page did not specify an open-source license. Many thanks to the authors.

[![Powered by Alma](https://alma.now/badge.svg)](https://alma.now)
