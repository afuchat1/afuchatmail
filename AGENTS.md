# Architecture rules

- Build composer send payloads through `buildEmailSendRequest`, keeping app and provider field names identical in a single request, because connected send services use different contracts and retrying a send risks duplicate delivery.