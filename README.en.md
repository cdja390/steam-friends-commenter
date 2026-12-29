<div align="center">

# Steam Friends Commenter

**Steam 好友批量留言助手** · [简体中文](README.md) | **English**

[![CI Tests](https://github.com/cdja390/steam-friends-commenter/actions/workflows/test.yml/badge.svg)](https://github.com/cdja390/steam-friends-commenter/actions/workflows/test.yml)
[![Version](https://img.shields.io/badge/version-3.5.4-66c0f4.svg)](https://github.com/cdja390/steam-friends-commenter/releases/tag/v3.5.4)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/cdja390/steam-friends-commenter/blob/main/LICENSE)
[![Greasy Fork](https://img.shields.io/badge/Greasy%20Fork-%23609472-670000.svg)](https://greasyfork.org/zh-CN/scripts/609472-steam-%E5%A5%BD%E5%8F%8B%E6%89%B9%E9%87%8F%E7%95%99%E8%A8%80%E5%8A%A9%E6%89%8B)

An open-source comment helper for the Steam friends list, built for **duplicate prevention, per-account isolation, cross-tab serialization**, and **effortless friend selection**.<br>
**Strictly for friendly greetings and holiday wishes among Steam friends.**

[Open Setup Guide](https://cdja390.github.io/steam-friends-commenter/?lang=en) · [Screenshots](#screenshots) · [Three Ways to Launch](#three-ways-to-launch) · [At a Glance](#at-a-glance) · [Changelog](CHANGELOG.md) · [Report an Issue](https://github.com/cdja390/steam-friends-commenter/issues)

</div>

> [!IMPORTANT]
> **Intended use**: This script is **only for everyday greetings and good wishes among friends. Spam, advertising, harassment, flooding, phishing, fraud, and any illegal use are strictly prohibited.** See [DISCLAIMER.md](https://github.com/cdja390/steam-friends-commenter/blob/main/DISCLAIMER.md).

---

## Quick Start

Sign in to Steam in a desktop browser and open [your friends list](https://steamcommunity.com/my/friends/). All three launch methods run the same script — pick just one. No Node.js or API key required.

| What you want to do | Open the guide | After refreshing the page |
| :--- | :--- | :--- |
| Try it once without extensions | [F12 Console · Copy in one click](https://cdja390.github.io/steam-friends-commenter/?lang=en#console) | Run the code again |
| Launch with one click when needed | [Bookmark · Drag or copy URL](https://cdja390.github.io/steam-friends-commenter/?lang=en#bookmark) | Click the bookmark again |
| Load automatically every time | [Userscript · One-click install](https://cdja390.github.io/steam-friends-commenter/?lang=en#userscript) | Panel loads automatically |

> [!TIP]
> **Launching never sends a comment automatically.** On your first run, set Batch cap to `1` and select one friend with a private nickname to verify the preview and recipient. Drafts, history, and exclusions are stored in your browser's site storage for Steam Community.

---

## Screenshots

Rendered in headless Chrome on a simulated friends page using fictional demo data. The UI follows Steam's language automatically or switches instantly:

| Simplified Chinese UI | English UI |
| :---: | :---: |
| ![Simplified Chinese UI](https://raw.githubusercontent.com/cdja390/steam-friends-commenter/main/docs/screenshots/panel-zh.png) | ![English UI](https://raw.githubusercontent.com/cdja390/steam-friends-commenter/main/docs/screenshots/panel-en.png) |

---

## At a Glance

| Area | What it does |
| :--- | :--- |
| **Account isolation** | Keeps selection, sent history, failures/pending receipts, exclusions, known friends, presets, and drafts separate per Steam account; shares delay, UI prefs, and templates globally. |
| **Duplicate prevention & locking** | Coordinates batches across tabs so only one run executes per account; interrupted or unclear responses become “Pending verification” and are skipped by default sends and retries. |
| **Personalized greetings** | Resolves custom messages → priority-ordered tag templates → global draft. Supports public `{name}`, `{alias|朋友}`, and `{A|B|C}` randomized text. |
| **Board checks & verification** | Optionally checks the latest 6 profile comments (identical text / 24h / 7d / 30d). Retries and one-click verification check original dispatch records first. |
| **Safe defaults & UX** | Starts with an empty selection without forcing management mode; hides risky actions and guards remove-friend. Includes Batch cap (`1` for safe trials), pause/resume, collapsible bar, filters, and New Round. |
| **Bilingual UI & responses** | Switches live between Simplified Chinese and English while recognizing Simplified Chinese, English, and Traditional Chinese (zh-TW) Steam responses. |

---

## Three Ways to Launch

> Open your own Steam Community friends list in a desktop browser and wait for it to finish loading. Run only code you trust. Never share your password, cookies, or sign-in details with anyone.

<details open>
<summary><strong>Option 1: F12 without installation</strong></summary>

1. Open the [console instructions](https://cdja390.github.io/steam-friends-commenter/?lang=en#console) and click **Copy compact 1-line** (or **Copy readable source** if you want to read the code first).
2. Return to [your friends list](https://steamcommunity.com/my/friends/), press **F12**, and select **Console**. Paste into the input area, press Enter, and wait about two seconds.
3. If your browser displays a security warning, stop pasting and use the userscript method. If the copy button is unavailable, use GitHub's copy button on the [source file](https://github.com/cdja390/steam-friends-commenter/blob/main/steam-friends-commenter.user.js).

</details>

<details>
<summary><strong>Option 2: Bookmark shortcut</strong></summary>

1. In Chrome or Edge, press **Ctrl + Shift + B** to show the bookmarks bar. Open the [bookmark instructions](https://cdja390.github.io/steam-friends-commenter/?lang=en#bookmark) and drag the Steam Friends Commenter bookmark to the bar.
2. If dragging is inconvenient, click **Copy bookmark URL**, right-click the bookmarks bar, create a bookmark, paste into its **URL** field, and save. **Do not paste it into the address bar.**
3. Return to [your friends list](https://steamcommunity.com/my/friends/) and click the saved bookmark. It contains the full script compressed into a single line (~119 KB) — save again to update. If your browser truncates long bookmarks or blocks execution, use the userscript or F12 method.

</details>

<details>
<summary><strong>Option 3: Userscript manager (recommended for regular use)</strong></summary>

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/). Enable userscript permissions if prompted by the extension.
2. Open the [userscript instructions](https://cdja390.github.io/steam-friends-commenter/?lang=en#userscript), click install, and confirm in your manager — or copy the URL to install from a link. Disable any older version first.
3. Open or refresh [your friends list](https://steamcommunity.com/my/friends/) and confirm the manager allows running on Steam Community. Update from your manager or revisit the setup page.

> [Greasy Fork](https://greasyfork.org/zh-CN/scripts/609472) is an optional source (check its page for its published version). The GitHub version uses the [main branch script on Pages](https://cdja390.github.io/steam-friends-commenter/steam-friends-commenter.user.js) (fallback: [raw URL](https://raw.githubusercontent.com/cdja390/steam-friends-commenter/main/steam-friends-commenter.user.js)). **Do not enable both at once.**

</details>

### Once the panel appears

Click “Manage Friends” on Steam, select one friend, write a greeting, and review the preview. Click “Send to Selected Friends” and check the recipient count and message in the confirmation dialog — nothing sends until you confirm. Cancel if you're only testing. If you see “Pending verification,” inspect the friend's comment board first to avoid posting twice.

If the panel doesn't appear, verify you are on your own `/id/<name>/friends/` or `/profiles/<17-digit-SteamID>/friends/` page, signed in with site storage enabled, then refresh and launch again with one method.

---

## Before Posting on Steam

1. **Before using `{name}` and the online filter for the first time**: select **1 friend with a private nickname**. Send a test comment or check the “First rendered preview” in the confirmation dialog to confirm no private nickname leaks.
2. **Failure imports and exports**: retain the `steam-friends-poster-failed` format. Represent each 17-digit SteamID64 as a JSON string (numeric IDs are skipped to avoid precision loss). Imports preserve pending-verification warnings even when descriptions are long or friends repeat.
3. **If you see a data corruption warning**: back up the raw value identified in the warning first, restore the affected list from a reliable backup, refresh, and verify. Clearing it outright can put already-messaged or excluded friends back into the queue.

---

## Technical Details & Safeguards

Expand any section below for exact behavior, storage details, edge cases, and migration notes:

<details>
<summary><strong>1. Account isolation, anti-duplicate receipts & cross-tab lock</strong></summary>

- **Migration prompt**: On first encounter with legacy single-account data, the script asks which account owns it so old lists never mix into a new account.
- **Cross-tab lock**: `navigator.locks` (with an `IndexedDB` upgrade-connection fallback) ensures only one batch sends, verifies, or mutates data per account at a time. Sending and verification hold the lock until cleanup completes. Tabs stay in sync via `storage` events.
- **Pre-dispatch checksum & in-flight tracking**: Before dispatch, the script saves a checksum of the exact outgoing text and timestamp (`fp_receipt:<account>:<id>`) plus `fp_inflight:<account>`. If either write fails, sending pauses. Checksums store no original text and are excluded from failure JSON exports.
- **Pending verification**: Interrupted pages or ambiguous responses mark the friend “Pending verification.” Normal sends and default batch retries skip them; if Steam rejects a manual retry, the earlier pending record stays intact.
- **Auto-pause & inline actions**: Two consecutive unclear receipts or two unrecognized rejections pause the queue and show inline actions next to the log to open the board, confirm delivery, or retry that friend (`[打开留言区]` `[确认已送达]` `[单条补发]`).
- **Safe defaults & high-risk guards**: Selection starts empty without forcing management mode (optional “Auto-select all on empty open” in presets & maintenance). Hides `block` / `unblock` / `add_broadcast_moderator`, requires second confirmation for `ExecFriendAction('remove')`, and blocks removal during sending.

</details>

<details>
<summary><strong>2. Languages & Steam response handling</strong></summary>

- **Bilingual UI (Simplified Chinese / English)**: Detects Steam language from `<html lang>` or `Steam_Language` cookie (defaulting to Simplified Chinese). Switch instantly via the top-right dropdown (`自动 (中/EN)` / `简体中文` / `English`); synced across tabs while preserving draft and log.
- **Cross-language records**: Status matching (pending verification, HTTP 429 rate limits, comments disabled) handles Chinese and English records alike, so switching languages never breaks existing lists or duplicate checks.
- **Traditional Chinese (zh-TW) responses**: Also recognizes `不允許…新增留言`, `此帳戶的設定不允許`, `該用戶的個人資料`, `過於頻繁`, `無法再次張貼`, and `請先登入` / `登入已過期`. Automatic UI detection still selects only Simplified Chinese or English.

</details>

<details>
<summary><strong>3. Friend profiles, tag templates & backups</strong></summary>

- **Profile editor**: Click `✎` in the bottom-right corner of a friend card to set a private note, public salutation, tags, or a custom message. Private notes stay local and are never sent. `{name}` uses the public Steam nickname; `{alias|朋友}` tries the public salutation, then public nickname, then the fallback.
- **Message resolution**: Custom message → highest-priority matching valid tag template → global draft. Previews label the message source and display a separate private note summary beside the name. Draft edits during sending update the preview after the batch ends. Combine status, tag, and keyword filters.
- **Public nickname isolation**: Names from old caches and failure JSON files appear only in local logs — never in `{name}`, `{alias}`, or re-exported failure files. Use `{name|朋友}` if no public nickname is available. Template storage errors are reported explicitly.
- **JSON backup & import**: Manage tag priorities and export profiles, rules, and templates (including private notes) from the presets and maintenance drawer. Imports merge into the current account, prioritizing imported profiles (up to 2500 total), preserving relative tag priorities, and keeping existing same-name templates. File limit: 5 MB; added template limit: 5000 characters.

</details>

<details>
<summary><strong>4. Pre-send board checks, retry verification & error handling</strong></summary>

- **Pre-send duplicate checks**: Off by default; options skip identical text or recent comments within 24h / 7d / 30d. Reads the latest 6 profile comments and rechecks the recipient list after each read so deselected or excluded friends won't be messaged (already-sent requests cannot be recalled).
- **Retries with board checks**: Individual retries, `[单条补发]`, and “Retry All” read the latest 6 comments when board checks are enabled. For pending friends, the script verifies the original dispatch record before checking the current draft — if a matching comment you posted within 5 minutes of dispatch is found, it confirms delivery and skips the retry even if you edited the draft.
- **Older matches & batch limit**: An older duplicate alone skips the retry while leaving the receipt pending. Board hits still count toward the batch cap; remaining friends wait for the next batch. When board checks are off, retries send directly.
- **Rate limits & expired sessions**: Structured status codes or multilingual errors (e.g., `message`) indicating a rate limit or expired session pause the queue immediately without falling back to profile HTML or advancing to the next friend. Only other HTTP 200 `success:false` responses fall back to profile HTML; expired sessions detected there also pause the queue.
- **Other board errors**: Explicit `403` comment denials record “Comments disabled.” Timeouts, `5xx`, or unrecognizable pages skip that friend; two consecutive failures pause the queue. Comments lacking an identifiable author or timestamp can be missed.
- **One-click verification**: Reads only the latest 6 comments and compares against dispatch records saved on this device within 30 days. Marks complete only if posted by you within 5 minutes of dispatch with a matching whitespace-collapsed checksum. Editing drafts, switching templates, or re-rolling random options leaves matching unaffected.
- **Manual verification**: Use when dispatch records are absent (old/imported data), timestamps are missing, comments are outside the window, checks find no match, or the device clock is far off. Confirm on the profile page, then click “Confirm Delivered” (确认已送达).

</details>

<details>
<summary><strong>5. Everyday controls, selection cleanup & pacing</strong></summary>

- **Collapsible mini bar**: “Collapse / Expand” hides forms, templates, filters, preview, log, and drawers while keeping title, status pills, language selector, and progress bar visible (synced across tabs; clicking a status pill expands).
- **Batch cap**: `Unlimited` / `1` / `10` / `20` / `30` / `50` / `100` (`1` for a safe first trial). Extras stay selected for the next batch.
- **Filters & randomization**: Five status pills (All / Pending / Selected / Failed / Hide excluded) only affect display. Supports `{A|B|C}` alternatives and `{name|朋友}`; previews show up to 10 random samples and re-draw at dispatch.
- **Pause/resume & notifications**: Pause anytime while keeping progress and the cross-tab lock; optional desktop notifications announce completion or stop reason.
- **New Round**: Clears sent records and retryable failures while keeping selection, exclusions, pending receipts, and comments-disabled records. When board checks use a time window, a 3-choice dialog offers keeping the rule, switching to identical-text skip, or canceling (Esc cancels, Tab cycles focus). Leaving the page or switching accounts cancels the open dialog.
- **Clear selection & stale cleanup**: “Clear Selection” keeps all records. Stale cleanup (`清理已失效`) unlocks only after the list finishes loading (card count ≥ total reported by Steam) and lists removed friends first. “Undo cleanup” restores only the most recent cleanup on the current page for the current account.
- **New friend indicators**: Only the first fully loaded list sets the known-friends baseline so staged loads don't mislabel existing friends. Later partial loads won't auto-select someone as new until fully loaded; exclusions and manual choices still apply.
- **Shortcuts & badges**: Select All, Invert Visible, Online / In-Game Only, Add/Remove Visible; CSS-only corner badges show `✓ Sent`, `🚫 Excluded`, `⚠️ Verify`, `🔒 Denied`, `❌ Failed`.
- **Draft safety & cooldown**: 300ms debounced autosave, `1000`-character reminder, `Ctrl/Cmd + Enter` send, progress bar / ETA countdown / `document.title` sync, optional ±20% jitter, and optional 65s auto-cooldown on post rate limits (off by default; does not apply to board-check rate limits).

</details>

<details>
<summary><strong>6. Migrating from earlier versions (2.8.x / 2.9.0)</strong></summary>

- Retains local storage keys (`fp_selected_ids`, `fp_sent_ids`, `fp_failed_ids`, `fp_excluded_ids`, `fp_known_ids`, `fp_schemes`, `fp_delay_sec`, etc.) and JSON export format so **existing records carry over automatically**.
- Uses its own `@name` and `@namespace`: **disable or uninstall the old script first** to prevent injecting two panels.

</details>

---

## Local Testing

Includes offline `jsdom` regression tests and isolated headless Chrome tests (all requests simulated — never contacts Steam or posts real comments):

```bash
npm install         # Install dev deps: jsdom, jquery, playwright-core (Node.js >= 20)
npm run check       # Syntax check
npm test            # Offline regression & UX tests (jsdom)
npm run test:chrome # Headless Chrome tests (requires Chrome / Chromium or CHROME_PATH)
npm run test:all    # Run all checks together
```

---

## Contact

- **Steam profile**: [QALAN](https://steamcommunity.com/id/QALAN/) — Feel free to add me as a friend!
- **Issues & feedback**: [GitHub Issues](https://github.com/cdja390/steam-friends-commenter/issues)

---

## Disclaimer & Credits

> Read [DISCLAIMER.md](https://github.com/cdja390/steam-friends-commenter/blob/main/DISCLAIMER.md) for the full bilingual terms.

- **Scope & abuse ban**: Strictly for friendly greetings among Steam friends. Spam, commercial or gray-market promotion, harassment, flooding, phishing, malicious links, and any unlawful use are strictly prohibited.
- **Platform rules & responsibility**: The [Steam Subscriber Agreement (SSA §4.C)](https://store.steampowered.com/agreement/#4) restricts unauthorized automated interactions, and [Steam Online Conduct](https://store.steampowered.com/online_conduct) prohibits spam and flooding. Provided “as is” (default 4s delay, adjustable `1–120`s, manual confirmation per round, never auto-sends on page load). **You alone are responsible** for any restrictions, bans, or legal consequences resulting from misuse.
- **AI-assisted development**: Nearly all code, tests, and documentation in this project were created with AI assistance and verified via offline regression and headless Chrome tests.
- **License & inspiration**: Released under the **[MIT License](https://github.com/cdja390/steam-friends-commenter/blob/main/LICENSE)** by `QALAN` (verify license compliance of any derived code before redistributing). Original concept and early inspiration from **Royalgamer06 / Revadike**'s [Steam Community - Friends Poster (#26001)](https://greasyfork.org/en/scripts/26001-steam-community-friends-poster) on Greasy Fork (no license specified on the original page).
