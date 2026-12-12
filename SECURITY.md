# Security changes in 5.0.0

Version 5.1 adds daily server orchestration: an exact-profile Chrome launcher, fixed-ID/parent-verified native messaging, user-token scheduled tasks at 12:15 Eastern with logon/watchdog catch-up, durable completion acknowledgement, graceful profile-only closure, and self-email alerts through the existing SMTP helper. Runtime/profile state is restricted to the current Windows user and SYSTEM. No cookies or SMTP passwords are copied, no listener/debugging port is opened, and no global/forced browser kill is used. The extension now requests `nativeMessaging` for this narrow local protocol.

This build narrows the reviewed upstream revision to Epic Games, Steam, and GOG. It is not a claim that software can be proven malware-free.

| Review issue | Resolution |
| --- | --- |
| Vulnerable runtime and development dependency chains | Removed the WXT/React/parser/browser-tool dependency tree. Build, tests, and packaged code use only native Node/Chrome facilities; zero third-party JavaScript packages. |
| Automatic author-site onboarding/uninstall metadata | Local onboarding only; uninstall URL cleared. |
| Diagnostics sent through GitHub URL | User-initiated local report download; no automatic upload or issue URL. |
| Full URLs in diagnostic logging | Fixed diagnostic wording and scrubbed bounded text; no page/iframe URLs, account names, cookies, or tokens are logged. |
| Untrusted product/image destinations | Strict store/route URL validation. No remote product images or extra external links in the extension. |
| Excess store permissions and header rewriting | Three-store hosts only. Removed other stores, tab-reading permission, and request-header rewriting. |
| Weak message dispatch | Only internal UI pages can change settings; job actions require the right tab, top frame, store/product path, random nonce, and live deadline. No web-message bridge or external messaging permission. |
| Epic final checkout safety | Current giveaway, expected title, visible zero product price, single checkout product, and zero checkout total checked; unknown or paid totals stop automation. Each confirmation checks authorization again. |
| Steam seen-title suppression and click-based counting | Attempts never equal ownership. Failed claims retry, with a one-hour automatic retry cooldown; manual checks bypass cooldown. Direct free-license flow revalidates matching product/zero price in both isolated and page worlds and polls ownership. |
| GOG malformed-response false success | Accepts only an empty JSON object acknowledgement, then requires confirmed giveaway status and unchanged product. HTML, null, arrays, empty content, and unexpected objects cannot count as success. |
| Interrupted worker or repeated waiting tabs | Session-persisted serialized jobs, deadlines, pending-tab tracking, periodic recovery and due-check catch-up. Reloaded checkouts are not resubmitted automatically. |

The UI does not collect credentials. Use the real store login pages and a persistent Chrome profile. Raw-cookie export cannot prevent store-side expiry and is deliberately absent.

## Validation limits

Automated tests use controlled store/Chrome fixtures and Windows supervisor/protocol tests, and public smoke checks are signed-out/read-only. The dashboard and popup were visually checked through a local preview with a mock Chrome interface. This does not replace installing the package in real server Chrome or completing signed-in claims. No signed-in game was claimed or store agreement/CAPTCHA handled during development. Initial installation and store sign-in remain user steps.

Steam cart-based checkout is intentionally left for manual completion rather than relying on a free-license selector that does not apply. Epic checkout selectors are conservative; unfamiliar layouts stop with a waiting tab. Browser shutdown, Windows sign-out, MFA, age gates, CAPTCHA, account revocation, store redesigns, and site restrictions can interrupt unattended operation. Confirm behavior on the actual server after sign-in, including Chrome startup and any remote-session/lock requirements.

Report problems by sharing a reviewed local report with the project owner. Do not submit cookies, browser-profile files, passwords, or tokens.
