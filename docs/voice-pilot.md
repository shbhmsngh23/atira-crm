# WhatsApp inbound pilot

Keep both ATIRA_VOICE_PILOT flags unset outside isolated staging. This branch targets a proposed staging DNS name only. No staging service is provisioned by this code.

## Release checklist

- [x] Preserve CRM and Agents branch tips. Port the inbound provider from Dograh def0f4cf to the customized Agents tree.
- [x] Test the encrypted handoff using synthetic credentials, local WebRTC audio, wallet isolation, repeated events and rollback.
- [ ] Verify ownership and HTTPS routing for agents-staging.atiralabs.com/api/v1/telephony/whatsapp/atira. Disable request body logging. Require Redis and isolated Postgres. Block general public ingress except the CRM service.
- [ ] Apply supabase/migrations/055_voice_pilot.sql in isolated AWS PostgreSQL only. Map one verified account to the test WABA and phone, one organization, one WhatsApp configuration containing only the phone identifier and one inbound workflow owned by that organization. Verify the workflow uses platform credentials with recording and external tools off. Set the rate in credits per minute and fund with sandbox credits only.
- [ ] Supply ATIRA_VOICE_ACCOUNT, ATIRA_VOICE_TESTER (international digits), ATIRA_VOICE_KEY (unique random 32 bytes as hex) to both services via separate staging secrets. Supply ATIRA_VOICE_ORG, ATIRA_VOICE_CONFIG and ATIRA_VOICE_WORKFLOW on Agents. Never set ATIRA_VOICE_UNIT_TEST on a service.
- [ ] Enable the pilot flags in staging. Verify GET /api/voice as an agent and an administrator. Check cross-workspace denial. Check that invalid envelopes return 403 and Redis failure returns 503. Enable the CRM route as an admin. The switch does not change Meta settings.
- [ ] Verify the test number, current Graph settings, eligible region and account limits. Preserve messages and the existing callback. Verify a signed calls sample reaches isolated staging before enabling the test phone. Never redirect production message traffic.
- [ ] Run a consented test call. Verify bidirectional speech, interruption, hangup from both ends, duplicate delivery and reconnect. Check workflow completion against Meta duration and the ledger. Do not record without consent.
- [ ] Block release until missing termination reconciliation, accepted-call acknowledgements, transcript and outcome sync, retention, managed billing and permission checks pass. No outbound or transfer support.

## Checks and rollback

Run npm test and npm run typecheck. To reproduce wallet checks install @electric-sql/pglite@0.6.4 in a temporary directory, copy tests/voice-wallet.mjs there and run the copy from the repository root. In the Agents environment run the telephony WhatsApp tests with isolated test settings. The loopback requires local UDP.

Monitor handoff failures, Redis availability, repeated 503s, stale holds over three minutes and unexpected charges. Never log SDP, credentials or transcripts. On failure disable new calls at the route, leave termination processing running and reconcile open reservations against verified events. Disable both flags, revert both deployments, then apply infra/rollback/055_voice_pilot.sql to archive settled records. Rotate the staging key. The rollback refuses open reservations.

Compute cost per connected minute from billable recognition minutes, input and output tokens, speech characters or seconds and monthly hosting divided by connected minutes. Measure silence, interruptions, concurrent capacity and egress before setting rates. No paid service is configured by this pilot.

## Temporary Mumbai verification

Package only committed code from the checked-out CRM and Agents trees with infra/voice-staging/package.sh. The CloudFormation template creates an unprivileged, time-limited CodeBuild job with access to one test archive and its own logs. It has no production secrets or publishing role. Remove the stack and staging archive after the test. This checks synthetic media, envelope compatibility and wallet logic. It does not expose a public endpoint or authorize real Meta calls.

The authenticated automation tick refunds a reservation after ten minutes with no termination receipt. A refund is final even if a late event arrives. Inspect unconfirmed rows manually. Keep the scheduler method aligned with its handler and verify the backlog before enabling any automatic processing.
