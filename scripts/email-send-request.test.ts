import { test } from "node:test";
import assert from "node:assert/strict";
import { buildEmailSendRequest } from "../src/lib/email-send-request";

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
});

test("copy and blind-copy recipients are preserved", () => {
  const request = buildEmailSendRequest(fields);
  assert.deepEqual(request.cc, ["copy@example.com"]);
  assert.deepEqual(request.bcc, ["private@example.com"]);
});