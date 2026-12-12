# Free Games Claim

A Chrome extension for Epic Games, Steam, and GOG free-to-keep giveaways. Uses your existing Chrome login sessions, checks on a schedule, and records confirmed ownership separately from attempts.

This fork is based on [spin311/epic-free-games-claim](https://github.com/spin311/epic-free-games-claim), reviewed at `3d091e15d45e86c1a1fd8fbde9404b7973c8d21b`. Version 5.0 replaces the WXT/React build with a small native Manifest V3 extension. Upstream history and GPL-3.0 licensing are retained. Only Epic, Steam, and GOG remain; no third-party JavaScript dependencies are installed or bundled.

## Install in Chrome on the server

1. Extract the release ZIP into a permanent folder on the server. The selected folder must contain `manifest.json`.
2. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select that folder.
3. Open the extension's **Settings & activity** page. Use each store's **Sign in / open store** button to sign in within that same Chrome profile. Select the store's remember-me option if offered.
4. Select **Check now**. Review any waiting tabs, then enable **Claim automatically**, choose the interval, and save settings.

Automatic claiming starts paused to give you time to sign in. Intervals are 1, 6, 12, or 24 hours. Chrome alarms check whether a run is due each minute and catch up after a missed run. Only one managed tab operates at a time. A waiting security-check tab is retained and will not be opened repeatedly; close it when finished and run **Check now** again.

Chrome must remain running in a signed-in Windows session. A minimized window is sufficient for normal browser operation; this extension is not a Windows service and does not install reboot/startup tasks. Actual locked-session and reboot behavior must be checked on your server. See [Chrome's alarm documentation](https://developer.chrome.com/docs/extensions/reference/api/alarms) for sleep and restart behavior.

## Scope and limits

- **Epic Games:** current weekly giveaways in the official promotions feed. The current offer, expected title, and visible zero product price must be verified before Get. If checkout appears, its single product and zero total must be verified before confirmation. Unrecognized layouts require manual review.
- **Steam:** full-game search results with a 100% discount. Direct `AddFreeLicense` claims are automated only with a verified zero final price and matching product. Steam's ownership API confirms completion. Other checkout flows are left for you to finish.
- **GOG:** current homepage giveaways. Fresh product identity, strict claim-response parsing, and giveaway-status confirmation prevent a malformed response from being counted as success.
- Mobile giveaways, game keys, trials, DLC, Prime Gaming, IndieGala, Microsoft, and Legacy Games are excluded. Age gates, CAPTCHA, expired sessions, and changed store layouts can require your attention.
- Store sign-in and sessions are managed by Chrome. The extension has no password form, cookie-export permission, raw-cookie backup, or guarantee against session expiry. Switching store accounts does not suppress future ownership checks based on old claim records.

## Privacy and permissions

Settings, game history, and bounded activity logs remain in `chrome.storage.local`. Active jobs use session storage and survive a service-worker restart. Store pages are contacted only for store operations; the Epic feed request omits credentials. No analytics, external onboarding/uninstall pages, external diagnostic submission, remote images, remote scripts, or request-header rewriting remain. The local report download occurs only when you select it; review its contents before sharing.

Required permissions: `storage`, `alarms`, and `scripting`. Host access is restricted to the Epic store and promotions API, Steam store, and GOG store. No all-sites, cookies, native messaging, debugger, proxy, webRequest, or declarativeNetRequest permission is requested.

## Development

Requires Node.js 20 or newer. No npm install is needed.

```text
node --test src/tests/*.test.cjs
node src/build.cjs
node src/check-public.cjs
```

The public smoke check is signed out and read-only; it does not exercise account claims. Tests exercise store parsing, checkout checks, message authorization, retry/pause behavior, stale products, and service-worker recovery with controlled fixtures.

- `src/extension/`: shipped browser code and interface.
- `src/tests/`: controlled tests and local UI preview server.
- `src/build.cjs`: dependency-free ZIP builder and permission/source checks.
- `data/chrome-extension/`: unpacked build, suitable for **Load unpacked**.
- `data/free-games-claim-chrome-5.0.0.zip`: release package.
- `data/build-manifest.json`: file hashes and release SHA-256.

All generated output and runtime files belong in `data/` and are excluded from Git. Do not commit browser profiles, cookies, keys, passwords, or private reports. [Security notes and remaining validation](SECURITY.md).
