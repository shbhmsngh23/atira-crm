# Instagram Direct setup

Atira CRM currently supports Instagram text DMs in the shared inbox. It can receive messages and send replies during Meta's standard messaging window. The customer-facing Meta login connection is implemented behind `META_INSTAGRAM_CONFIG_ID`; admins can also connect by entering a token manually.

## Meta app configuration

1. Use the dedicated **Atira CRM** Meta app owned by the verified Atira Labs business portfolio. Do not use the File & Style app.
2. Meta's **Instagram API (unified login)** configuration was created on 2026-12-13 and Meta labels it **Instagram Login Compatible**. It uses a system-user access token and requires Instagram account access. Configuration ID: `4840319812960284`.
3. Store that configuration ID as `META_INSTAGRAM_CONFIG_ID` in AWS Secrets Manager. The App ID is configured by the ECS template; store the app secret as `META_APP_SECRET`.
4. Deploy the app on HTTPS, then set the Instagram webhook callback to `https://<your-domain>/api/instagram/webhook` and subscribe the app to the `messages` webhook field. The customer account subscription is also made during connection.

The Meta dashboard was inspected and updated on 2026-12-13: the app is unpublished and webhook callback settings are blank. The Instagram Unified Login setup now recognizes the new configuration as compatible. A separate Facebook Login for Business configuration (`1061176220359207`) exists for Page and Instagram assets. The Instagram permissions are only in test access until Meta review grants advanced access. Atira Labs business verification is approved, but Tech Provider onboarding, permission review, and app publication remain separate steps. The WhatsApp Tech Provider onboarding page returned blank, so the WABA Embedded Signup config is still missing.

## Customer connection

1. The customer signs in to Atira CRM and opens **Settings → Instagram**.
2. Select **Continue with Meta**, approve the requested Instagram account access, and select the professional account returned by Meta.
3. Atira validates the account, subscribes it to message webhooks, and encrypts the token and webhook verification token at rest.
4. Complete the app-level webhook setup described above. Send a DM to the connected professional account and reply from the Atira inbox to verify inbound and outbound delivery.

The account must be Instagram Professional. Current channel support is text inbound and text replies. Media, story mentions/replies, comment-to-DM workflows, Instagram broadcasts, and Instagram-specific automation actions are not implemented yet. Do not advertise those as available.

## Manual fallback

If Meta login is not configured, an admin may provide the professional account ID and access token in Settings. The API validates the identity and subscribes the account before saving. The token is encrypted with `ENCRYPTION_KEY`; the generated webhook verification token is shown once and must be copied into Meta's webhook setup.
