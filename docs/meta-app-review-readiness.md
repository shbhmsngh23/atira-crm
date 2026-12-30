# Meta App Review readiness

This checklist tracks the Atira CRM app-review draft. It is preparation only;
do not submit the draft until the live product demos and permission-specific
recordings have been checked.

## Follow-up review

The subsequent review draft covers Business Asset User Profile Access and Human Agent. Both need real demonstrations. Verify processor countries, the required messaging permission and receipt of a personal support reply outside the standard window. See [service coverage](product-coverage.md) for release gaps.

## Historical initial submission notes

The status and percentage figures below were recorded before the initial submission. They do not describe the current draft.

- Business verification: approved.
- App status: live.
- App Review: **Not submitted**.
- App settings and verification steps: complete in the current draft.
- Allowed usage: incomplete.
- Data handling: complete in the current draft.
- Reviewer instructions: incomplete.
- `whatsapp_business_messaging`: required API test calls show complete; screencast
  and allowed-usage agreement remain.
- `whatsapp_business_management`: business description, API test calls,
  screencast, and allowed-usage agreement must be completed.
- The draft contains the permission requests listed below. Remove any request
  that Atira CRM does not actually need before preparing its review materials.

The draft requests: `Human Agent`, `instagram_business_basic`,
`instagram_business_manage_messages`, `whatsapp_business_messaging`,
`pages_show_list`, `pages_manage_metadata`, `pages_messaging`,
`business_management`, `instagram_manage_messages`, `pages_read_engagement`,
`public_profile`, `whatsapp_business_management`, and `instagram_basic`.
Review this list for duplicates and scopes the product does not use before
recording permission videos. In the live dashboard, `whatsapp_business_messaging`
API test calls are complete, but its screencast and allowed-use agreement are
not. `whatsapp_business_management` still needs its business description before
Meta enables its form, plus its template-management API test calls, screencast,
and allowed-use agreement. Meta's current form also requests Page messaging
reproduction instructions and custom developer questions for Instagram Basic.
Every remaining retained permission must be checked in its own form; do not
assume one video or one test call satisfies all permissions.

## Permission demonstrations to capture

Each video should show the business-facing Atira CRM interface, use a Meta test
asset, and make the result visible in the relevant Meta product. Keep customer
data and access tokens off-screen.

| Capability | Demo evidence |
| --- | --- |
| WhatsApp messaging | Show the connected test number in Atira CRM, send a message from the inbox, and show it arrive in WhatsApp. Also show an inbound test reply appearing in the same conversation. |
| WhatsApp management | Create or sync a message template through Atira CRM, show the template and its Meta status, and include the completed WhatsApp API test calls required by Meta. |
| Instagram messaging | Connect a test Professional account, receive a DM in the shared inbox, and reply from Atira CRM; verify the reply in Instagram. |
| Messenger messaging | Connect a test Facebook Page, receive a Page message in the shared inbox, and reply from Atira CRM; verify the reply in Messenger. |
| Human Agent | Show the agent handoff and permitted human response path, and explain the allowed use requested in Meta's form. |
| Basic/profile/business access | Show only the account and asset selection or profile fields that the app actually uses. Do not claim access to unrelated Page or Instagram data. |

The live App Review form lists 13 requests: `Human Agent`,
`instagram_business_basic`, `instagram_business_manage_messages`,
`whatsapp_business_messaging`, `pages_show_list`, `pages_manage_metadata`,
`pages_messaging`, `business_management`, `instagram_manage_messages`,
`pages_read_engagement`, `public_profile`, `whatsapp_business_management`, and
`instagram_basic`. It is still **Not submitted**. Allowed usage is 0% complete
and reviewer instructions are 0% complete; verification, app settings, and
data handling are marked complete. Every retained permission needs its own
accurate use description, required screencast, policy agreement, test calls
where requested, and permission-specific questions. Meta requests Page
messaging reproduction instructions, Instagram Basic custom questions,
WhatsApp Business Management business description and test calls, and API test
calls for some Page scopes. Meta also flags permission dependencies; satisfy
those only for permissions retained in the submission.

## Live test checkpoint (2026-12-14)

- Production CRM login is active as the Atira Labs workspace owner.
- Settings show Instagram `@app.atiralabs` connected and Facebook Page
  `Atira Labs` connected.
- Settings and Inbox show WhatsApp **Not Connected**; there are no WhatsApp
  conversations in the inbox.
- The shared inbox currently has **no conversations**, so no real inbound or
  outbound Instagram or Messenger conversation has been verified in the CRM.
- The latest user-sent Instagram DM is visible in Meta Business Suite for
  `app.atiralabs`, but not in Atira CRM. This confirms the message reached
  Meta's own inbox, not that the CRM webhook received or stored it.
- Code inspection found that the Instagram connect path subscribed the
  Instagram account ID directly. For this Facebook Login messaging setup, the
  linked Facebook Page must be subscribed with its Page access token. A fix is
  prepared in the working tree to validate that Page/Instagram link, subscribe
  the Page, and expose admin-only, token-free webhook diagnostics. It has not
  yet been deployed or verified against a new live DM.
- All three deployed production webhook GET verification challenges passed
  (Instagram, Messenger, WhatsApp) using the configured AWS secret. This
  verifies endpoint reachability and challenge-token handling only; it does
  not prove Meta is delivering message events.
- The WhatsApp Embedded Signup picker did not expose the existing Meta test
  WABA. It presented a phone-number onboarding path and unrelated assets, so
  none were selected. The CRM's WABA configuration remains unset; consequently
  its WhatsApp API connection test is disabled and the test WABA has not been
  exercised through the CRM inbox.
- AI Agents shows **No AI agents yet** and Atira AI balance **0 credits**.
  No AI reply path is configured or testable from the current workspace.
- No permission-specific screencasts have been recorded. No evidence should
  imply message delivery until real inbound and outbound messages appear in
  both the channel and Atira inbox.

## Demo gate before submission

- The WhatsApp, Instagram, and Messenger test assets connect without manual
  customer credential entry.
- At least one inbound and one outbound message are verified in the Atira CRM
  inbox for each channel being requested.
- WhatsApp template creation and Meta status synchronization are verified.
- Webhooks are subscribed, signature-verified, and the event is visible in the
  inbox before any AI or automation reply is shown.
- Human handoff, agent assignment, and disabled-AI behavior are demonstrated.
- No screenshot or recording contains access tokens, verification codes,
  customer personal data, or unrelated businesses' assets.
- The app's privacy policy, data deletion page, contact email, and reviewer
  test instructions are reachable and consistent with the production build.
- Every retained permission has its own accurate explanation, required test
  calls, screencast, policy agreement, and any Meta-specific questions answered.
- The completed draft still says **Not submitted** until Samar reviews the
  final materials and explicitly asks to submit.

## Important Meta login constraint

Meta exposes WhatsApp Embedded Signup as a separate Facebook Login for Business
variation from the General Page/Instagram asset flow. Atira CRM should present
these as a guided connection journey with no token or ID copying, while handling
the WhatsApp selection and Page/Instagram selection through their respective
Meta flows. Do not pass the General configuration ID as the WhatsApp
configuration or promise that one Meta popup returns all three asset types.

## Recording status

No permission screencast is approved as evidence yet. Record each demo only
after the matching live test succeeds end-to-end and the screen shows the
Atira inbox plus the corresponding Meta test asset. Do not create synthetic
conversations or edit a video to imply a message was delivered when Meta did
not confirm it. Keep the review draft unsubmitted until the recordings,
permission forms, reviewer instructions, and final app behavior have all been
checked.
