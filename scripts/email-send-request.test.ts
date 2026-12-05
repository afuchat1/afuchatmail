import { test } from "node:test";
import assert from "node:assert/strict";
import { buildEmailSendRequest, getInitialSender, resolveOwnedSender } from "../src/lib/email-send-request";

const fields = {
  from_address: "sender@afuchat.com",
  to_addresses: ["recipient@example.com"],
  cc_addresses: ["copy@example.com"],
  bcc_addresses: ["private@example.com"],
  subject: "Recipient regression check",
  body_html: "<p>Hello</p>",
  body_text: "Hello",
  attachments: [],
};

test("a populated recipient reaches the connected send service as to", () => {
  const request = buildEmailSendRequest(fields);
  assert.deepEqual(request.to, ["recipient@example.com"]);
  assert.deepEqual(request.to_addresses, request.to);
});

test("sender and message use both supported send contracts", () => {
  const request = buildEmailSendRequest(fields);
  assert.equal(request.from, "sender@afuchat.com");
  assert.equal(request.html, "<p>Hello</p>");
  assert.equal(request.text, "Hello");
  assert.equal(request.body, "<p>Hello</p>");
});

test("the connected service receives its required fromEmail sender field", () => {
  const request = buildEmailSendRequest(fields);
  assert.equal(request.fromEmail, "sender@afuchat.com");
  assert.equal(request.fromEmail, request.from_address);
  assert.equal(request.fromEmail, request.from);
});

test("the connected service receives message content in its required body field", () => {
  assert.equal(buildEmailSendRequest(fields).body, "<p>Hello</p>");
  assert.equal(buildEmailSendRequest({ ...fields, body_html: "" }).body, "Hello");
});

test("copy and blind-copy recipients are preserved", () => {
  const request = buildEmailSendRequest(fields);
  assert.deepEqual(request.cc, ["copy@example.com"]);
  assert.deepEqual(request.bcc, ["private@example.com"]);
});

const addresses = [
  { full_email: "alias@afuchat.com", is_primary: false },
  { full_email: "sender@afuchat.com", is_primary: true },
];

test("reply composer selects its mailbox sender instead of leaving From empty", () => {
  assert.equal(getInitialSender("alias@afuchat.com", addresses), "alias@afuchat.com");
});

test("composer without a mailbox preference selects the primary address", () => {
  assert.equal(getInitialSender(undefined, addresses), "sender@afuchat.com");
  assert.equal(getInitialSender(undefined, [addresses[0]]), "alias@afuchat.com");
});

test("a typed sender must match an owned address", () => {
  assert.equal(resolveOwnedSender(" SENDER@AFUCHAT.COM ", addresses), "sender@afuchat.com");
  assert.equal(resolveOwnedSender("stranger@example.com", addresses), "");
  assert.equal(resolveOwnedSender("", addresses), "");
});

test("empty or malformed sender cannot produce a send request", () => {
  assert.throws(() => buildEmailSendRequest({ ...fields, from_address: "" }));
  assert.throws(() => buildEmailSendRequest({ ...fields, from_address: "sender" }));
});