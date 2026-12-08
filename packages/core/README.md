# @seamless-auth/messaging

Provider-agnostic auth messaging core for SeamlessAuth.

## Start here

New to Seamless Auth? The [self-hosted quickstart](https://docs.seamlessauth.com/start/quickstart/) runs the full stack locally with Docker. If Seamless hosts your auth instance, follow the [managed quickstart](https://docs.seamlessauth.com/start/managed-quickstart/) instead. The [compatibility matrix](https://docs.seamlessauth.com/build/ecosystem/#compatibility-matrix) lists which package versions work together.

This package owns the shared messaging contracts and the auth-focused service surface for:

- OTP email
- OTP SMS
- magic link email
- passkey enrollment invite email (`sendEnrollmentInviteEmail(...)`)

It exposes:

- email and SMS transport interfaces
- auth-domain message operations
- optional per-flow custom handlers
- optional per-flow message overrides

Provider adapters live in separate packages.

## Input checks and escaping

The built-in templates HTML-escape every value they place in an HTML body: the app name, the
code and the link. Text bodies and subjects carry the values as given.

Before a default message is built, the service checks its input:

- `appName` is one line with no control characters.
- Email addresses are a single address, bare or as `Name <address>`. The address has no
  whitespace or separators, and the name is either quoted or has none of `,;:@<>"\()[]`.
- Codes are printable characters with no whitespace.
- `signInUrl` is an `http:` or `https:` URL.
- `magicLinkUrl` is an `http:` or `https:` URL, or uses one of the app's own schemes listed in
  `appLinkSchemes`.

To send magic links into a native app, list its schemes:

```ts
createAuthMessagingService({
  appName: "My App",
  email,
  appLinkSchemes: ["myapp"], // allows myapp://auth?token=...
});
```

Schemes a browser or mail client handles itself, such as `javascript:`, `data:` or `file:`, are
refused in `appLinkSchemes`. Any scheme not listed is refused in `magicLinkUrl`.

Links are sent in their normalized form (`new URL(value).href`). Custom handlers receive the
input unchanged and do their own checks.
