# Roadmap
- [x] Remove status and incident pages, links, and the deployed monitoring function
- [x] Keep malformed and wide email bodies fully accessible inside previews (phone and desktop checked)
- [ ] Retire stored status history and monitoring schedules (blocked: database connection unavailable)
- [x] Fix "receiver empty" error when sending by matching the connected send service's recipient fields
- [x] Select the mailbox sender when composing and prevent empty From requests
- [x] Reproduce the live sender rejection and supply the required fromEmail and body fields
- [ ] Deploy matching Telegram send-field updates (blocked: deployment access to the external project is unavailable)
- [ ] Finish moving data to the chosen Supabase project (blocked: one user conflict)
