import test from "node:test";
import assert from "node:assert/strict";

import { createAuthMessagingService, MessagingProviderError } from "../packages/core/dist/index.js";
import { createAwsEmailTransport, createAwsSmsTransport } from "../packages/aws/dist/index.js";
import { createTwilioSmsTransport } from "../packages/twilio/dist/index.js";

test("AWS SES provider sends normalized email payloads", async () => {
  let capturedCommand;

  const provider = createAwsEmailTransport({
    region: "us-east-1",
    fromEmail: "noreply@example.com",
    sesClient: {
      async send(command) {
        capturedCommand = command;
        return { MessageId: "ses-123" };
      },
    },
  });

  const result = await provider.send({
    to: "user@example.com",
    subject: "Verify your email",
    text: "Code: ABCDEF",
    html: "<p>Code: <strong>ABCDEF</strong></p>",
  });

  assert.equal(result.accepted, true);
  assert.equal(result.provider, "aws-ses");
  assert.equal(result.channel, "email");
  assert.equal(result.messageId, "ses-123");
  assert.equal(capturedCommand.input.FromEmailAddress, "noreply@example.com");
  assert.deepEqual(capturedCommand.input.Destination.ToAddresses, ["user@example.com"]);
  assert.equal(capturedCommand.input.Content.Simple.Subject.Data, "Verify your email");
  assert.equal(capturedCommand.input.Content.Simple.Body.Text.Data, "Code: ABCDEF");
  assert.equal(capturedCommand.input.Content.Simple.Headers, undefined);
});

test("AWS SES provider passes custom headers through", async () => {
  let capturedCommand;

  const provider = createAwsEmailTransport({
    region: "us-east-1",
    fromEmail: "noreply@example.com",
    sesClient: {
      async send(command) {
        capturedCommand = command;
        return { MessageId: "ses-456" };
      },
    },
  });

  await provider.send({
    to: "user@example.com",
    subject: "What's new",
    text: "A note.",
    headers: {
      "List-Unsubscribe": "<https://api.example.com/unsubscribe/abc>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });

  assert.deepEqual(capturedCommand.input.Content.Simple.Headers, [
    { Name: "List-Unsubscribe", Value: "<https://api.example.com/unsubscribe/abc>" },
    { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
  ]);
});

test("AWS SES provider refuses headers that would inject or collide", async () => {
  const provider = createAwsEmailTransport({
    region: "us-east-1",
    fromEmail: "noreply@example.com",
    sesClient: {
      async send() {
        throw new Error("should not be sent");
      },
    },
  });
  const base = { to: "user@example.com", subject: "Hi", text: "Hello" };

  for (const headers of [
    { "List-Unsubscribe": "<https://a.example>\r\nBcc: x@example.com" },
    { "Bad Name": "value" },
    { Subject: "Another subject" },
    { "X-Empty": " " },
  ]) {
    await assert.rejects(provider.send({ ...base, headers }), { code: "INVALID_INPUT" });
  }
});

test("AWS SNS provider sends SMS with sender ID when configured", async () => {
  let capturedCommand;

  const provider = createAwsSmsTransport({
    region: "us-east-1",
    senderId: "SEAMLESS",
    snsClient: {
      async send(command) {
        capturedCommand = command;
        return { MessageId: "sns-123" };
      },
    },
  });

  const result = await provider.send({
    to: "+15551234567",
    body: "Your code is 123456",
  });

  assert.equal(result.accepted, true);
  assert.equal(result.provider, "aws-sns");
  assert.equal(result.channel, "sms");
  assert.equal(result.messageId, "sns-123");
  assert.equal(capturedCommand.input.PhoneNumber, "+15551234567");
  assert.equal(capturedCommand.input.Message, "Your code is 123456");
  assert.equal(
    capturedCommand.input.MessageAttributes["AWS.SNS.SMS.SenderID"].StringValue,
    "SEAMLESS",
  );
});

test("Twilio provider sends SMS and returns normalized delivery results", async () => {
  let capturedInput;

  const provider = createTwilioSmsTransport({
    accountSid: "AC123",
    authToken: "secret",
    fromNumber: "+15557654321",
    client: {
      messages: {
        async create(input) {
          capturedInput = input;
          return { sid: "SM123", status: "queued" };
        },
      },
    },
  });

  const result = await provider.send({
    to: "+15551234567",
    body: "Your code is 654321",
  });

  assert.equal(result.accepted, true);
  assert.equal(result.provider, "twilio");
  assert.equal(result.channel, "sms");
  assert.equal(result.messageId, "SM123");
  assert.deepEqual(capturedInput, {
    to: "+15551234567",
    from: "+15557654321",
    body: "Your code is 654321",
  });
});

test("Mixed provider composition works for SES email plus Twilio SMS", async () => {
  const deliveries = [];

  const messaging = createAuthMessagingService({
    appName: "Seamless Demo",
    email: createAwsEmailTransport({
      region: "us-east-1",
      fromEmail: "noreply@example.com",
      sesClient: {
        async send(command) {
          deliveries.push({
            type: "email",
            input: command.input,
          });
          return { MessageId: "ses-mixed-1" };
        },
      },
    }),
    sms: createTwilioSmsTransport({
      accountSid: "AC123",
      authToken: "secret",
      fromNumber: "+15557654321",
      client: {
        messages: {
          async create(input) {
            deliveries.push({
              type: "sms",
              input,
            });
            return { sid: "SM456", status: "queued" };
          },
        },
      },
    }),
  });

  const emailResult = await messaging.sendMagicLinkEmail({
    to: "user@example.com",
    magicLinkUrl: "https://app.example.com/verify?token=abc",
  });
  const smsResult = await messaging.sendOtpSms({
    to: "+15551234567",
    token: 123456,
  });

  assert.equal(emailResult.provider, "aws-ses");
  assert.equal(smsResult.provider, "twilio");
  assert.equal(deliveries[0].type, "email");
  assert.equal(deliveries[1].type, "sms");
  assert.match(deliveries[0].input.Content.Simple.Subject.Data, /sign-in link/i);
  assert.match(deliveries[1].input.body, /123456/);
});

test("Twilio provider wraps delivery failures consistently", async () => {
  const provider = createTwilioSmsTransport({
    accountSid: "AC123",
    authToken: "secret",
    fromNumber: "+15557654321",
    client: {
      messages: {
        async create() {
          throw new Error("Twilio API rejected the request");
        },
      },
    },
  });

  await assert.rejects(
    provider.send({
      to: "+15551234567",
      body: "Your code is 654321",
    }),
    (error) => {
      assert.equal(error instanceof MessagingProviderError, true);
      assert.equal(error.provider, "twilio");
      assert.equal(error.channel, "sms");
      assert.match(error.message, /Twilio API rejected the request/);
      return true;
    },
  );
});

test("Custom handlers can override transport usage for individual flows", async () => {
  const delivered = [];

  const messaging = createAuthMessagingService({
    appName: "Seamless Demo",
    email: createAwsEmailTransport({
      region: "us-east-1",
      fromEmail: "noreply@example.com",
      sesClient: {
        async send(command) {
          delivered.push({ kind: "email", input: command.input });
          return { MessageId: "ses-handler-test" };
        },
      },
    }),
    handlers: {
      async sendOtpSms(input) {
        delivered.push({ kind: "custom-sms", input });
        return {
          accepted: true,
          provider: "custom-sms-handler",
          channel: "sms",
          messageId: "custom-1",
        };
      },
    },
  });

  const smsResult = await messaging.sendOtpSms({
    to: "+15551234567",
    token: 123456,
  });
  const emailResult = await messaging.sendOtpEmail({
    to: "user@example.com",
    token: "ABCDEF",
  });

  assert.equal(smsResult.provider, "custom-sms-handler");
  assert.equal(emailResult.provider, "aws-ses");
  assert.equal(delivered[0].kind, "custom-sms");
  assert.equal(delivered[1].kind, "email");
});

test("Message overrides can customize built-in templates without replacing transports", async () => {
  let capturedInput;

  const messaging = createAuthMessagingService({
    appName: "Seamless Demo",
    sms: createTwilioSmsTransport({
      accountSid: "AC123",
      authToken: "secret",
      fromNumber: "+15557654321",
      client: {
        messages: {
          async create(input) {
            capturedInput = input;
            return { sid: "SM999", status: "queued" };
          },
        },
      },
    }),
    overrides: {
      otpSms(input, defaults, context) {
        return {
          ...defaults,
          body: `[${context.appName}] code=${input.token}`,
        };
      },
    },
  });

  await messaging.sendOtpSms({
    to: "+15551234567",
    token: 444111,
  });

  assert.equal(capturedInput.body, "[Seamless Demo] code=444111");
});

function sesCapture(delivered) {
  return createAwsEmailTransport({
    region: "us-east-1",
    fromEmail: "noreply@example.com",
    sesClient: {
      async send(command) {
        delivered.push(command.input);
        return { MessageId: "ses-invite" };
      },
    },
  });
}

test("Enrollment invites link to the sign-in page", async () => {
  const delivered = [];
  const messaging = createAuthMessagingService({
    appName: "Seamless Demo",
    email: sesCapture(delivered),
  });

  const result = await messaging.sendEnrollmentInviteEmail({
    to: "user@example.com",
    signInUrl: "https://app.example.com/login",
  });

  assert.equal(result.provider, "aws-ses");
  assert.match(delivered[0].Content.Simple.Subject.Data, /add a passkey/i);
  assert.match(delivered[0].Content.Simple.Body.Text.Data, /https:\/\/app\.example\.com\/login/);
  assert.match(
    delivered[0].Content.Simple.Body.Html.Data,
    /href="https:\/\/app\.example\.com\/login"/,
  );
});

test("Enrollment invites honour a custom handler and an override", async () => {
  const handled = [];
  const viaHandler = createAuthMessagingService({
    appName: "Seamless Demo",
    handlers: {
      async sendEnrollmentInviteEmail(input) {
        handled.push(input);
        return { accepted: true, provider: "custom", channel: "email", messageId: "c-1" };
      },
    },
  });
  await viaHandler.sendEnrollmentInviteEmail({
    to: "user@example.com",
    signInUrl: "https://app.example.com/login",
  });
  assert.equal(handled[0].signInUrl, "https://app.example.com/login");

  const delivered = [];
  const viaOverride = createAuthMessagingService({
    appName: "Seamless Demo",
    email: sesCapture(delivered),
    overrides: {
      enrollmentInviteEmail(input, defaults, context) {
        return { ...defaults, subject: `[${context.appName}] passkeys for ${input.to}` };
      },
    },
  });
  await viaOverride.sendEnrollmentInviteEmail({
    to: "user@example.com",
    signInUrl: "https://app.example.com/login",
  });
  assert.equal(
    delivered[0].Content.Simple.Subject.Data,
    "[Seamless Demo] passkeys for user@example.com",
  );
});

test("Enrollment invites reject a sign-in URL that is not a URL", async () => {
  const messaging = createAuthMessagingService({
    appName: "Seamless Demo",
    email: sesCapture([]),
  });

  await assert.rejects(
    messaging.sendEnrollmentInviteEmail({ to: "user@example.com", signInUrl: "not a url" }),
  );
});

const MARKUP_APP_NAME = `<img src=x onerror="alert('x')"> & Co`;
const ESCAPED_APP_NAME = "&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt; &amp; Co";

test("HTML templates escape markup in the app name and token", async () => {
  const delivered = [];
  const messaging = createAuthMessagingService({
    appName: MARKUP_APP_NAME,
    email: sesCapture(delivered),
  });

  await messaging.sendOtpEmail({ to: "user@example.com", token: "<b>123</b>" });
  await messaging.sendMagicLinkEmail({
    to: "user@example.com",
    magicLinkUrl: "https://app.example.com/verify-magiclink?token=abc",
  });
  await messaging.sendEnrollmentInviteEmail({
    to: "user@example.com",
    signInUrl: "https://app.example.com/login",
  });

  for (const input of delivered) {
    const html = input.Content.Simple.Body.Html.Data;
    assert.ok(html.includes(ESCAPED_APP_NAME), html);
    assert.ok(!html.includes("<img"), html);
    assert.ok(!html.includes("<b>"), html);
    // Text bodies and subjects are not HTML, so they carry the name as given.
    assert.ok(input.Content.Simple.Body.Text.Data.includes(MARKUP_APP_NAME));
    assert.ok(input.Content.Simple.Subject.Data.includes(MARKUP_APP_NAME));
  }

  assert.ok(delivered[0].Content.Simple.Body.Html.Data.includes("&lt;b&gt;123&lt;/b&gt;"));
  assert.ok(delivered[0].Content.Simple.Body.Text.Data.includes("<b>123</b>"));
});

test("HTML templates escape the link and keep it inside its href", async () => {
  const delivered = [];
  const messaging = createAuthMessagingService({
    appName: "Seamless Demo",
    email: sesCapture(delivered),
  });

  await messaging.sendMagicLinkEmail({
    to: "user@example.com",
    magicLinkUrl: `https://app.example.com/verify-magiclink?a=1&token=x"><script>'#code=c"`,
  });

  const html = delivered[0].Content.Simple.Body.Html.Data;
  const href = /href="([^"]*)"/.exec(html)[1];
  assert.equal(
    href,
    "https://app.example.com/verify-magiclink?a=1&amp;token=x%22%3E%3Cscript%3E%27#code=c%22",
  );
  assert.ok(!html.includes("<script>"), html);
  assert.equal((html.match(/</g) ?? []).length, (html.match(/>/g) ?? []).length);
});

test("Magic links may use an app's own URL scheme once it is configured", async () => {
  const delivered = [];
  const messaging = createAuthMessagingService({
    appName: "Seamless Demo",
    email: sesCapture(delivered),
    appLinkSchemes: ["MyApp:"],
  });

  await messaging.sendMagicLinkEmail({
    to: "user@example.com",
    magicLinkUrl: "myapp://verify-magiclink?token=abc#code=def",
  });

  assert.match(
    delivered[0].Content.Simple.Body.Html.Data,
    /href="myapp:\/\/verify-magiclink\?token=abc#code=def"/,
  );
  assert.ok(
    delivered[0].Content.Simple.Body.Text.Data.includes(
      "myapp://verify-magiclink?token=abc#code=def",
    ),
  );
});

test("Magic links refuse schemes that are not configured", async () => {
  const unconfigured = createAuthMessagingService({
    appName: "Seamless Demo",
    email: sesCapture([]),
  });
  await assert.rejects(
    unconfigured.sendMagicLinkEmail({
      to: "user@example.com",
      magicLinkUrl: "myapp://verify-magiclink?token=abc",
    }),
    { code: "INVALID_INPUT" },
  );

  const messaging = createAuthMessagingService({
    appName: "Seamless Demo",
    email: sesCapture([]),
    appLinkSchemes: ["myapp"],
  });

  for (const magicLinkUrl of [
    "ms-msdt:/id",
    "smb://evil/share",
    "itms-services://?action=download-manifest&url=https://evil.example",
    "otherapp://verify",
    "\tjavascript:alert(1)",
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "ftp://example.com/",
    "not a url",
  ]) {
    await assert.rejects(
      messaging.sendMagicLinkEmail({ to: "user@example.com", magicLinkUrl }),
      { code: "INVALID_INPUT" },
      magicLinkUrl,
    );
  }
});

test("App link schemes that a browser or mail client handles are refused", () => {
  for (const scheme of ["javascript", "data:", "HTTP", "file", "", "1app", 42]) {
    assert.throws(
      () =>
        createAuthMessagingService({
          appName: "Seamless Demo",
          email: sesCapture([]),
          appLinkSchemes: [scheme],
        }),
      { code: "INVALID_CONFIGURATION" },
      String(scheme),
    );
  }
});

test("Sign-in URLs must be HTTP(S)", async () => {
  const messaging = createAuthMessagingService({
    appName: "Seamless Demo",
    email: sesCapture([]),
    appLinkSchemes: ["myapp"],
  });

  for (const signInUrl of ["myapp://login", "javascript:alert(1)", "httpx://example.com/"]) {
    await assert.rejects(
      messaging.sendEnrollmentInviteEmail({ to: "user@example.com", signInUrl }),
      { code: "INVALID_INPUT" },
      signInUrl,
    );
  }
});

test("Validators refuse line breaks and malformed addresses and tokens", async () => {
  for (const appName of ["Demo\r\nBcc: x@example.com", "A\u202eB"]) {
    assert.throws(() => createAuthMessagingService({ appName, email: sesCapture([]) }), appName);
  }

  const messaging = createAuthMessagingService({
    appName: "Seamless Demo",
    email: sesCapture([]),
  });

  for (const to of [
    "user@example.com\r\nBcc: x@example.com",
    "user@@example.com",
    "a@b@example.com",
    "user name@example.com",
    "user@example..com",
    "user@.example.com",
    "<script>@example.com",
    "@example.com",
    "victim@evil.example, Name <user@example.com>",
    "c@evil.example,<user@example.com>",
    "grp: c@evil.example; <user@example.com>",
    'x"<user@example.com>',
    "us\u200ber@example.com",
    "\u202emoc.elpmaxe@resu",
  ]) {
    await assert.rejects(
      messaging.sendOtpEmail({ to, token: "123456" }),
      { code: "INVALID_INPUT" },
      to,
    );
  }

  for (const token of ["", "12 34", "1234\n", " "]) {
    await assert.rejects(
      messaging.sendOtpEmail({ to: "user@example.com", token }),
      { code: "INVALID_INPUT" },
      JSON.stringify(token),
    );
  }

  for (const fromEmail of [
    "Seamless Demo <noreply@example.com>",
    '"Example, Inc." <noreply@example.com>',
    "Müller <noreply@example.com>",
  ]) {
    assert.doesNotThrow(
      () =>
        createAwsEmailTransport({ region: "us-east-1", fromEmail, sesClient: { async send() {} } }),
      fromEmail,
    );
  }
});
