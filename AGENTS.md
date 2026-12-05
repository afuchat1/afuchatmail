# Architecture rules

- Build composer send payloads through `buildEmailSendRequest`, keeping sender aliases identical and supplying the connected service's required `fromEmail` and `body` fields in a single request, because connected send services use different contracts and retrying a send risks duplicate delivery.
- Render received HTML through EmailBodyFrame with scripts disabled, parent-side size observers, and internal horizontal scrolling; untrusted layouts must not escape or clip within the mailbox.