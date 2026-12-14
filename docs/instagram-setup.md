# Instagram Direct setup

Atira CRM currently supports Instagram text DMs in the shared inbox. It can receive messages and send replies during Meta's standard messaging window. Customer connection uses Facebook Login for Business; no IDs or tokens should need to be copied into the customer-facing flow.

## Meta app configuration

1. Use the dedicated **Atira CRM** Meta app owned by the verified Atira Labs business portfolio. Do not use the File & Style app.
2. Meta's **Instagram API (unified login)** configuration was created on 2026-12-13 and Meta labels it **Instagram Login Compatible**. It uses a system-user access token and requires Instagram account access. Configuration ID: `4840319812960284`.
3. Store the Instagram Login configuration ID as `META_INSTAGRAM_CONFIG_ID` in AWS Secrets Manager. For the General Page/Instagram asset picker, use the compatible Facebook Login for Business configuration through `BusinessConnectConfigId`. The App ID is configured by the ECS template; store the app secret as `META_APP_SECRET`.
4. Deploy the app on HTTPS, then set the Instagram webhook callback to `https://<your-domain>/api/instagram/webhook` and subscribe the app to the `messages` webhook field. The customer account subscription is also made during connection.

Meta dashboard state last checked 2026-12-14: the app is live, the General Page/Instagram configuration (`1061176220359207`) and Instagram Login configuration (`4840319812960284`) exist, and the current App Review draft remains unsubmitted. Business verification is approved. Permission review and Tech Provider onboarding are separate from business verification. WhatsApp uses its own Embedded Signup configuration (`1529866482422290`); do not substitute either General or Instagram Login configuration for it.

## Customer connection

1. The customer signs in to Atira CRM and opens **Settings → Instagram**.
2. Select **Continue with Meta**, approve the requested Instagram account access, and select the professional account returned by Meta.
3. Atira validates the account, subscribes it to message webhooks, and encrypts the token and webhook verification token at rest.
4. Complete the app-level webhook setup described above. Send a DM to the connected professional account and reply from the Atira inbox to verify inbound and outbound delivery.

The account must be Instagram Professional. Current channel support is text inbound and text replies. Media, story mentions/replies, comment-to-DM workflows, Instagram broadcasts, and Instagram-specific automation actions are not implemented yet. Do not advertise those as available.

If Meta login is not configured, the customer-facing connect button should remain disabled with an actionable administrator status. Do not ask customers to paste credentials as a workaround for an incomplete Meta configuration.
