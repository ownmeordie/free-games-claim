# Free Games Claim

A Chrome extension for Epic Games, Steam, and GOG free-to-keep giveaways. Uses your existing Chrome login sessions, checks on a schedule, and records confirmed ownership separately from attempts.

This fork is based on [spin311/epic-free-games-claim](https://github.com/spin311/epic-free-games-claim), reviewed at `3d091e15d45e86c1a1fd8fbde9404b7973c8d21b`. Version 5.1 uses a small native Manifest V3 extension with a Windows daily launcher. Upstream history and GPL-3.0 licensing are retained. Only Epic, Steam, and GOG remain; no third-party JavaScript or Python packages are installed or bundled.

## Install in Chrome on the server

1. Use **Free Games Claim Setup** on the server desktop. This opens the dedicated persistent Chrome profile. The server launcher/native host must be installed first using `src/server/install.ps1 -OpenSetup`.
2. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select that folder.
3. Open the extension's **Settings & activity** page. Use each store's **Sign in / open store** button to sign in within that same Chrome profile. Select the store's remember-me option if offered.
4. Select **Check now**. Review any waiting tabs, then enable **daily claiming** and save settings.

Daily claiming starts paused to give you time to sign in. At **12:15 Eastern** the Windows task opens the same dedicated Chrome profile. The extension reports the completed run through a native-messaging host, which saves the result before acknowledging it. Successful runs close that profile's Chrome windows normally. Sign-in, CAPTCHA, and other claim problems keep Chrome open and send a self-email through the existing Expenses SMTP helper. No SMTP credentials are copied into this project. Use **Free Games Claim Status** on the server desktop for the saved local report.

Chrome only needs to run during the daily check or while you resolve an issue. Windows must remain signed in: tasks use the existing interactive user token, not a stored Windows password. The logon/five-minute watchdog catches up after a missed 12:15 run and recovers an interrupted supervisor. Browser crash recovery is limited to two relaunches and a 30-minute run budget. No process-name-wide or forced Chrome termination is used. Locked-desktop and real reboot behavior still require validation on the server.

The dedicated profile is `data/chrome-profile/`; other applications keep their own browser profiles and process trees. Native-host requests are accepted only from this extension's fixed ID and a Chrome ancestor using the exact dedicated data directory. No network control port or remote-debugging connection is opened. Persistent login cookies stay in Chrome; exporting cookies cannot prevent store-side session expiry or revocation.

## Scope and limits

- **Epic Games:** current weekly giveaways in the official promotions feed. The current offer, expected title, and visible zero product price must be verified before Get. If checkout appears, its single product and zero total must be verified before confirmation. Unrecognized layouts require manual review.
- **Steam:** full-game search results with a 100% discount. Direct `AddFreeLicense` claims are automated only with a verified zero final price and matching product. Steam's ownership API confirms completion. Other checkout flows are left for you to finish.
- **GOG:** current homepage giveaways. Fresh product identity, strict claim-response parsing, and giveaway-status confirmation prevent a malformed response from being counted as success.
- Mobile giveaways, game keys, trials, DLC, Prime Gaming, IndieGala, Microsoft, and Legacy Games are excluded. Age gates, CAPTCHA, expired sessions, and changed store layouts can require your attention.
- Store sign-in and sessions are managed by Chrome. The extension has no password form, cookie-export permission, raw-cookie backup, or guarantee against session expiry. Switching store accounts does not suppress future ownership checks based on old claim records.

## Privacy and permissions

Settings, game history, and bounded activity logs remain in `chrome.storage.local`. Active jobs use session storage and survive a service-worker restart. Store pages are contacted only for store operations; the Epic feed request omits credentials. No analytics, external onboarding/uninstall pages, external diagnostic submission, remote images, remote scripts, or request-header rewriting remain. The local report download occurs only when you select it; review its contents before sharing.

Required permissions: `storage`, `alarms`, `scripting`, and `nativeMessaging`. The native host's allowlist names exactly this extension ID; its protocol supports state, a daily run, and result acknowledgement, with no arbitrary shell commands. Host access is restricted to the Epic store and promotions API, Steam store, and GOG store. No all-sites, cookies, debugger, proxy, webRequest, or declarativeNetRequest permission is requested.

## Development

Requires Node.js 20 or newer. No npm install is needed.

```text
node --test src/tests/*.test.cjs
node src/build.cjs
node src/check-public.cjs
python -m unittest discover -s src/tests -p server_test.py
```

The public smoke check is signed out and read-only; it does not exercise account claims. Tests exercise store parsing, checkout checks, message authorization, retry/pause behavior, stale products, and service-worker recovery with controlled fixtures.

- `src/extension/`: shipped browser code and interface.
- `src/tests/`: controlled tests and local UI preview server.
- `src/build.cjs`: dependency-free ZIP builder and permission/source checks.
- `src/server/`: windowless daily supervisor, native host, installer, email reuse, and read-only sibling-app cleanup audit.
- `data/chrome-extension/`: unpacked build, suitable for **Load unpacked**.
- `data/free-games-claim-chrome-5.1.0.zip`: release package.
- `data/build-manifest.json`: file hashes and release SHA-256.

All generated output and runtime files belong in `data/` and are excluded from Git. Do not commit browser profiles, cookies, keys, passwords, or private reports. [Security notes and remaining validation](SECURITY.md).
