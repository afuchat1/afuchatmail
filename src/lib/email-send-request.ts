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

// Support both the app's stored-email contract and the connected provider's
// send contract. Both names must carry identical values on the first request;
// retrying with another format could deliver the same email twice.
export function buildEmailSendRequest(fields: EmailSendFields) {
  return {
    ...fields,
    from: fields.from_address,
    to: fields.to_addresses,
    cc: fields.cc_addresses,
    bcc: fields.bcc_addresses,
    html: fields.body_html,
    text: fields.body_text,
    replyTo: fields.reply_to,
  };
}