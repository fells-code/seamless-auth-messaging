# @seamless-auth/messaging

## 0.3.2

### Patch Changes

- caa55f9: HTML-escape the app name, code and link in the built-in email templates, and tighten input checks. `appName` must be a single line, codes must be printable with no whitespace, and email addresses must be a single well-formed address (bare or `Name <address>`, with the name quoted or free of separators). Control, zero-width and text-direction characters are refused in names and addresses. `signInUrl` and `magicLinkUrl` must be exactly `http:` or `https:`. A new optional `appLinkSchemes` option (for example `["myapp"]`) lets magic links use an app's own scheme such as `myapp://auth`; schemes a browser or mail client handles itself, such as `javascript:`, `data:` or `file:`, are refused there. Links are sent in their normalized `new URL(value).href` form. Text bodies are unchanged.

## 0.3.1

### Patch Changes

- 4e19974: Depend on `@seamless-auth/types` ^0.34.0, the version the auth API and server adapters use, so an install no longer carries two copies. Types 0.34.0 adds the optional `headers` field to `EmailMessage`, so `EmailMessage` is now the shared type itself rather than a local extension of it. Its shape is unchanged.

## 0.3.0

### Minor Changes

- 12fff84: Email messages can carry custom headers, such as `List-Unsubscribe` and `List-Unsubscribe-Post` for one-click unsubscribe. Header names and values are validated so a caller cannot inject further headers, and the headers the transport sets from the message itself (From, To, Subject) are refused.

  The AWS email transport now sends through SES v2 (`@aws-sdk/client-sesv2`), since the v1 SendEmail call cannot carry custom headers. The IAM action is still `ses:SendEmail`. A `sesClient` passed in config must now be an SES v2 client, or anything that accepts the v2 `SendEmailCommand`.

- 68daa76: The message data shapes (`MessagingChannel`, `DeliveryResult`, `EmailMessage`, `SmsMessage`, `SendOtpEmailInput`, `SendOtpSmsInput` and `SendMagicLinkEmailInput`) now come from `@seamless-auth/types`, the same definitions the auth API and server adapters use. `AuthDeliveryInstruction`, the delivery payload the API returns when the adopter owns delivery, is now exported too. The shapes are unchanged, and `@seamless-auth/types` is only referenced by the type declarations, so nothing new loads at runtime.
