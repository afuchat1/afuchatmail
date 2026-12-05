interface EmailSendFields {
  from_address: string;
  to_addresses: string[];
  cc_addresses: string[];
  bcc_addresses: string[];
  subject: string;
  body_html: string;
  body_text: string;
  reply_to?: string;
  attachments: Array<{ name: string; size: number; path: string }>;
  thread_id?: string;
  in_reply_to?: string;
  scheduled_at?: string;
}

interface OwnedSender {
  full_email: string;
  is_primary: boolean;
}

export function resolveOwnedSender(value: string, addresses: OwnedSender[]): string {
  const normalized = value.trim().toLowerCase();
  return addresses.find((address) => address.full_email.toLowerCase() === normalized)?.full_email || "";
}

export function getInitialSender(preferred: string | undefined, addresses: OwnedSender[]): string {
  return resolveOwnedSender(preferred || "", addresses) ||
    addresses.find((address) => address.is_primary)?.full_email ||
    addresses[0]?.full_email || "";
}

// Support both the app's stored-email contract and the connected provider's
// send contract. Both names must carry identical values on the first request;
// retrying with another format could deliver the same email twice.
export function buildEmailSendRequest(fields: EmailSendFields) {
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(fields.from_address)) {
    throw new Error("Select a valid sender address before sending.");
  }
  return {
    ...fields,
    from: fields.from_address,
    fromEmail: fields.from_address,
    to: fields.to_addresses,
    cc: fields.cc_addresses,
    bcc: fields.bcc_addresses,
    html: fields.body_html,
    text: fields.body_text,
    body: fields.body_html || fields.body_text,
    replyTo: fields.reply_to,
  };
}