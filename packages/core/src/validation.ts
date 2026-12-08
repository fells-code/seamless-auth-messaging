import { MessagingConfigurationError, MessagingError } from "./errors.js";
import type { EmailMessage, SmsMessage } from "./types.js";

export function assertNonEmptyString(value: unknown, fieldName: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new MessagingConfigurationError(`"${fieldName}" must be a non-empty string.`);
  }
}

// A bare address, or one with a display name as in `Example <no-reply@example.com>`.
// No whitespace, quotes, brackets or separators in the address itself, and a display
// name that is either quoted or free of separators, so neither part can smuggle in a
// second recipient or a header.
const BARE_ADDRESS = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+$/;
const NAMED_ADDRESS = /^(?:"(?:[^"\\]|\\.)*"\s*|[^"()<>[\]\\,;:@]+)<([^<>]+)>$/;
// Control characters, line and paragraph separators, and the zero-width and
// direction-changing characters that can make one name or address look like another.
const CONTROL_CHARACTER =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;

export function assertLikelyEmail(value: string, fieldName: string): void {
  const address =
    typeof value === "string" && !CONTROL_CHARACTER.test(value)
      ? (NAMED_ADDRESS.exec(value.trim())?.[1] ?? value)
      : undefined;
  const domain = address?.split("@")[1];

  if (
    address === undefined ||
    !BARE_ADDRESS.test(address) ||
    domain === undefined ||
    domain.split(".").some((label) => label.length === 0)
  ) {
    throw new MessagingError("INVALID_INPUT", `"${fieldName}" must be a valid email address.`);
  }
}

export function assertLikelyPhoneNumber(value: string, fieldName: string): void {
  if (!/^\+?[1-9]\d{6,14}$/.test(value)) {
    throw new MessagingError(
      "INVALID_INPUT",
      `"${fieldName}" must be a valid E.164-like phone number.`,
    );
  }
}

function parseUrl(value: string, fieldName: string, expected: string): URL {
  try {
    return new URL(value);
  } catch (error) {
    throw new MessagingError("INVALID_INPUT", `"${fieldName}" must be a valid ${expected}.`, error);
  }
}

export function assertLikelyUrl(value: string, fieldName: string): void {
  const parsed = parseUrl(value, fieldName, "HTTP(S) URL");

  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.hostname === "") {
    throw new MessagingError("INVALID_INPUT", `"${fieldName}" must be a valid HTTP(S) URL.`);
  }
}

// Schemes a browser or mail client acts on itself rather than handing to an
// installed app. Refused even when configured, to catch a misconfiguration.
const NON_APP_SCHEMES = new Set([
  "about:",
  "blob:",
  "data:",
  "file:",
  "filesystem:",
  "ftp:",
  "http:",
  "https:",
  "intent:",
  "javascript:",
  "mailto:",
  "sms:",
  "tel:",
  "view-source:",
  "vbscript:",
  "ws:",
  "wss:",
]);

/**
 * Checks a list of an app's own URL schemes, such as `["myapp"]`, and returns them
 * in the form `URL.protocol` reports (`myapp:`).
 */
export function normalizeAppLinkSchemes(schemes: unknown, fieldName: string): Set<string> {
  if (schemes === undefined) {
    return new Set();
  }

  if (!Array.isArray(schemes)) {
    throw new MessagingConfigurationError(`"${fieldName}" must be an array of URL schemes.`);
  }

  return new Set(
    schemes.map((scheme) => {
      const protocol =
        typeof scheme === "string" ? `${scheme.toLowerCase().replace(/:$/, "")}:` : "";

      if (!/^[a-z][a-z0-9+.-]*:$/.test(protocol) || NON_APP_SCHEMES.has(protocol)) {
        throw new MessagingConfigurationError(
          `"${fieldName}" entry ${JSON.stringify(scheme)} is not an app's own URL scheme.`,
        );
      }

      return protocol;
    }),
  );
}

/**
 * An HTTP(S) URL, or a link into an installed app through one of the given schemes
 * (from `normalizeAppLinkSchemes`).
 */
export function assertLikelyAppLinkUrl(
  value: string,
  fieldName: string,
  appLinkSchemes: ReadonlySet<string> = new Set(),
): void {
  const parsed = parseUrl(value, fieldName, "HTTP(S) or app link URL");

  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    assertLikelyUrl(value, fieldName);
    return;
  }

  if (!appLinkSchemes.has(parsed.protocol)) {
    throw new MessagingError(
      "INVALID_INPUT",
      `"${fieldName}" must be an HTTP(S) URL, or use a scheme listed in "options.appLinkSchemes".`,
    );
  }
}

/**
 * A single-line value with no control characters, such as an application name that
 * ends up in a subject line.
 */
export function assertSingleLineString(value: unknown, fieldName: string): asserts value is string {
  assertNonEmptyString(value, fieldName);

  if (CONTROL_CHARACTER.test(value)) {
    throw new MessagingConfigurationError(
      `"${fieldName}" must be on a single line with no control characters.`,
    );
  }
}

/**
 * A one-time code or token: printable, with no whitespace.
 */
export function assertToken(value: unknown, fieldName: string): asserts value is string {
  if (typeof value !== "string" || !/^[\x21-\x7e]+$/.test(value)) {
    throw new MessagingError(
      "INVALID_INPUT",
      `"${fieldName}" must be a non-empty token of printable characters with no spaces.`,
    );
  }
}

export function assertEmailMessage(message: EmailMessage): void {
  assertNonEmptyString(message.to, "message.to");
  assertLikelyEmail(message.to, "message.to");
  assertNonEmptyString(message.subject, "message.subject");
  assertNonEmptyString(message.text, "message.text");

  if (message.from) {
    assertNonEmptyString(message.from, "message.from");
    assertLikelyEmail(message.from, "message.from");
  }

  if (message.html !== undefined) {
    assertNonEmptyString(message.html, "message.html");
  }

  if (message.headers !== undefined) {
    assertEmailHeaders(message.headers);
  }
}

// RFC 5322 field names are printable ASCII without a colon. A line break in
// either part would let a caller inject further headers, or a body.
const HEADER_NAME = /^[!-9;-~]+$/;
const LINE_BREAK = /[\r\n]/;

// Set by the transport from the message's own fields, so a header naming one
// would be a second, conflicting copy.
const RESERVED_HEADERS = new Set(["from", "to", "cc", "bcc", "subject", "content-type"]);

export function assertEmailHeaders(headers: Record<string, string>): void {
  if (typeof headers !== "object" || headers === null || Array.isArray(headers)) {
    throw new MessagingError("INVALID_INPUT", `"message.headers" must be an object.`);
  }

  for (const [name, value] of Object.entries(headers)) {
    if (!HEADER_NAME.test(name)) {
      throw new MessagingError("INVALID_INPUT", `"${name}" is not a valid header name.`);
    }

    if (RESERVED_HEADERS.has(name.toLowerCase())) {
      throw new MessagingError(
        "INVALID_INPUT",
        `"${name}" is set from the message itself and cannot be passed as a header.`,
      );
    }

    if (typeof value !== "string" || value.trim().length === 0 || LINE_BREAK.test(value)) {
      throw new MessagingError(
        "INVALID_INPUT",
        `The "${name}" header must be a non-empty string on a single line.`,
      );
    }
  }
}

export function assertSmsMessage(message: SmsMessage): void {
  assertNonEmptyString(message.to, "message.to");
  assertLikelyPhoneNumber(message.to, "message.to");
  assertNonEmptyString(message.body, "message.body");

  if (message.from) {
    assertNonEmptyString(message.from, "message.from");
  }
}
