---
"@seamless-auth/messaging": patch
---

HTML-escape the app name, code and link in the built-in email templates, and tighten input checks. `appName` must be a single line, codes must be printable with no whitespace, and email addresses must be a single well-formed address (bare or `Name <address>`). `signInUrl` must be exactly `http:` or `https:`. `magicLinkUrl` may now also use an app's own scheme, such as `myapp://auth`, so magic links to an allow-listed custom-scheme redirect are sent instead of rejected; `javascript:`, `data:`, `file:` and other schemes a browser or mail client handles itself are refused. Links are sent in their normalized `new URL(value).href` form. Text bodies are unchanged.
