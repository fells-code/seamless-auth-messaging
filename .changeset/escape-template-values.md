---
"@seamless-auth/messaging": patch
---

HTML-escape the app name, code and link in the built-in email templates, and tighten input checks. `appName` must be a single line, codes must be printable with no whitespace, and email addresses must be a single well-formed address (bare or `Name <address>`, with the name quoted or free of separators). Control, zero-width and text-direction characters are refused in names and addresses. `signInUrl` and `magicLinkUrl` must be exactly `http:` or `https:`. A new optional `appLinkSchemes` option (for example `["myapp"]`) lets magic links use an app's own scheme such as `myapp://auth`; schemes a browser or mail client handles itself, such as `javascript:`, `data:` or `file:`, are refused there. Links are sent in their normalized `new URL(value).href` form. Text bodies are unchanged.
