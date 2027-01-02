# Atira CRM service coverage

Local working tree based on 7bb61b4, 31 December 2026 IST. This is an engineering inventory. A browser fixture exercises the interface with synthetic records. It cannot establish delivery, provider approval, actual charges or production uptime.

## What the two sites describe

[Atira Labs](https://atiralabs.com/) presents CRM, Agents, Ads and POS as separate applications. This audit covers the 16 linked platform pages, four product pages, pricing, developers and integrations. It treats each claim as a requirement to check against this repository. The misspelled domain atirablabs.com did not resolve.

WATI groups customer acquisition, messaging, commerce, support, automation and integrations across several products and plans. Sources include [WATI's public platform](https://www.wati.io/), [plan comparison](https://www.wati.io/pricing/), [inbox](https://www.wati.io/shared-team-inbox/), [channels](https://www.wati.io/omnichannel-inbox/), [AI](https://www.wati.io/wati-ai/), [calling](https://www.wati.io/whatsapp-business-calling/), [catalogue](https://www.wati.io/whatsapp-catalog/) and [integration directory](https://www.wati.io/integrations-library/). Private dashboards and contractual offerings were outside this comparison.

## Release checklist

| Area | Current evidence in this CRM | Work needed before advertising full coverage |
|---|---|---|
| [Team inbox](https://atiralabs.com/platform/team-inbox) | Three channels, assignment, internal notes, contact tags, history, quick replies, shared queue, timed takeover and editable translated drafts. Separate conversation IDs per channel. | Test multiple concurrent signed-in operators, real assignment notifications and account switching. Verify any cross-channel identity links by consent. |
| [AI chat](https://atiralabs.com/platform/ai-chat-agent) | Channel priority, prompts, platform and customer keys, knowledge retrieval, usage ledger, AI handoff and credit reservation. | Validate paid calls, actual wallet reconciliation and provider regions. Calendar, customer order lookup and unrestricted external tools are not established. |
| [Notifications](https://atiralabs.com/platform/notifications) | In-app queue and assignment alerts, browser opt-in, inbound and delivery failure alerts. Device privacy and local quiet hours passed Chrome tests locally. Existing delivery relies on an open application. | Test true background push, device revocation, multiple devices and retry handling. Test approved customer notification templates independently. |
| [WhatsApp API](https://atiralabs.com/platform/whatsapp-business-api) | Embedded Signup, token expiry checks, template submission, synchronisation, messaging and media routes. | Independent business pilot with a lasting authorization, customer payment method, asset isolation, disconnect and reconnection. Test number success alone is insufficient. |
| [Coexistence](https://atiralabs.com/platform/coexistence) | Connected-number checks and business app echo handling. | Real device onboarding, history consent and import, duplicate suppression, app/API message reconciliation. |
| [Instagram](https://atiralabs.com/platform/instagram-automation) and Messenger | DM webhooks, text replies and channel agents. Names fall back to verified conversation participants. | Messenger photo fetch returned Graph 100/33. Complete Business Asset User Profile Access and Human Agent evidence. Test per-post comments, private replies, story mentions and permission revocation. |
| [Calling](https://atiralabs.com/platform/whatsapp-calling) | Synthetic probes passed. Owner declined the CRM route change. Receiver and proxy removed. Test line off. | Call from approved tester, verify real audio, interruption, hangup, cost, no recording upload and teardown. Then build tenant routing, caller permission tracking, business hours, transfers, logs and missed-call handling. |
| [AI voice](https://atiralabs.com/platform/ai-voice-agent) | Dograh adapter and isolated QA workflow live in the separate Agents project. | Tenant-scoped workflows, emergency stop, metering, retention controls, consent, recording and transcript policy. No open production calling route. |
| [Broadcasts](https://atiralabs.com/platform/broadcasts) | Audience selection, templates, scheduling, queue and resume routes, delivery tracking. | Run opted-in test campaigns with suppression lists, stop/retry and duplicate protection under load. Validate cost and conversion reporting. |
| [Automation](https://atiralabs.com/platform/automation) and [chatbot builder](https://atiralabs.com/platform/chatbot-builder) | Keyword and event rules, delays, visual flows, handoff, fallback and scheduled workers. | Test outstanding delayed actions across takeover, regional working hours, language routing, AI-built workflows, team capacity and round-robin assignment. |
| [Click-to-WhatsApp](https://atiralabs.com/platform/click-to-whatsapp-ads) | Migration 056 and the production dashboard support ad IDs, distinct chats, latest chat links and CSV. No live ad referral observed yet. | Verify consent, retention and deduplication with live test traffic. Validate Conversions API, campaign reporting, budgets and ads permissions in a test account. |
| [Website widget](https://atiralabs.com/platform/website-chat-widget) | Local configurable floating WhatsApp link, page-specific greetings, QR, copyable embed. No third-party tracker. | Publish the static script before external installation. Test merchant content-security policies, mobile webviews and accessibility. The customer's editable text is not verified ad attribution. |
| [Catalogue and payments](https://atiralabs.com/platform/catalog-payments) | Workspace subscription and AI credit billing exist separately from checkout. | Build product sync, stock reconciliation, carts, order webhooks, checkout, refund and payment confirmation. Validate Shopify and WooCommerce independently. |
| [TikTok](https://atiralabs.com/platform/tiktok-messaging) | No verified TikTok channel in this repository. | Eligible-market test account, OAuth, review, DMs, ads leads, refresh, deletion and inbox support. |
| [Integrations](https://atiralabs.com/integrations), [developers](https://atiralabs.com/developers) and [MCP](https://atiralabs.com/platform/mcp) | Versioned contacts, conversations, messaging, broadcasts and webhook routes. CRM MCP server with scoped read and optional write tools. | Verify individual HubSpot, Salesforce, Zoho, Sheets, calendar, commerce and automation connectors, OAuth renewals and per-tenant credentials. CRM MCP does not certify calling tools. |
| [Subscription](https://atiralabs.com/pricing) | Trial screens, plan selection, Razorpay routes, AI credit packages and Meta billing link. | Validate signed payment events, failed renewals, refunds, tax invoices, live plan enforcement and billing ownership with a pilot. No charge performed here. |
| [Ads](https://atiralabs.com/products/ads), [Agents](https://atiralabs.com/products/agents) and [POS](https://atiralabs.com/products/pos) | Separate products from [CRM](https://atiralabs.com/products/crm). | Audit each repository independently before claiming shared identity, data sync, campaign management, restaurant billing or inventory integration. |

## Local test and rollout notes

- Run npm test, npx tsc --noEmit, npm run lint and npm run build -- --webpack. Run npm run test:ui against the local server on 127.0.0.1 port 3168. Its provider and database responses are fixtures.
- Run node tests/handover-db.mjs with PGLITE_MODULE set to the installed absolute path of @electric-sql/pglite/dist/index.js. The script creates a disposable schema, applies migration 055 twice and validates all three channels. Repeat against a full staging database before rollout.
- Migration 055 must precede the new application. It adds columns, an audit table, notifications, two triggers and a revision-aware claim function. Existing workers should drain first. Validate rollback against a backup. The inbound trigger remains active if only the frontend is rolled back.
- Timed takeover is opt-in. The existing authenticated scheduler releases expired assignments. No timer sends a message. A subsequent inbound is subject to channel rules, agent availability, current plan and credits. An already accepted external send cannot be recalled.
- Keep Human Agent eligibility separate from routing. Use a human operator for the approved test thread. Record the actual extended-window reply, verified receipt and profile retrieval. Resolve processor country disclosures and Meta's messaging-scope dependency before submitting any new review.


## Release priorities after the WATI comparison

The [WATI platform](https://www.wati.io/) and [plan comparison](https://www.wati.io/pricing/) were checked again on 31 December 2026. These are public feature families. The comparison cannot establish behavior behind a paid login.

| Priority | Capability | Atira acceptance test still required |
|---|---|---|
| 1 | Operator assignment and reporting | Apply 057 before switching the application. Race two workers against the same and different chats on staging. Confirm one assignment per unowned chat, a stable cursor, a matching notification, and a correct operator CSV. The local PostgreSQL race test passed with 16 requests, 12 chats and four assignments per agent. Run bash tests/routing-race.sh to reproduce. |
| 1 | Team inbox and privacy | Confirm permission boundaries on search, exports, media, APIs and notifications. Test masked phone numbers, restricted conversations, IP allowlists and access revocation independently. Private desktop previews alone cannot enforce data access. |
| 1 | Reliable campaign delivery | Exercise opted-out addresses, provider limits, interrupted sends, transient retries and permanent failures. Reconcile per-recipient delivery and link clicks. Benchmark throughput before making performance claims. |
| 1 | Customer onboarding | Verify a second business with no app role, multi-number isolation, coexistence history, token renewal and disconnect, payment ownership and billing failures. |
| 2 | Service and sales automation | Verify forms, chatbot branches, CRM tasks, assignment by team and availability, human escalation, AI tool permissions and agent vs bot reports. Evaluate multilingual resolution and satisfaction scoring with consent. |
| 2 | Growth channels | Verify Instagram triggers, website lead capture and attribution across ads. Connect authorized Meta, TikTok and Google ad accounts. Test conversion deduplication, spend reconciliation and revenue attribution. |
| 2 | Commerce | Test catalog updates, stock changes, orders, carts, checkout, receipts and refunds with Shopify and WooCommerce sandbox merchants. |
| 2 | API and integrations | Validate per-tenant installation, OAuth refresh, signed event retries, MCP permissions, API limits and connector removal. |
| 3 | Voice and social expansion | Require a live test before advertising WhatsApp calling. Validate interruption, consent, language selection, transcript controls and costs. Use authorized test accounts for TikTok DMs and additional social identities. |

### Migration 057 and rollback

Round robin distributes eligible unassigned open or pending conversations among owners, admins and agents in a workspace. It does not infer availability. An explicit agent selection can reassign the targeted conversation. Contact-only events with multiple active chats are skipped. The service role alone may execute the new function through the API. If rollout fails, pause affected rules before rolling the app back. Leave the cursor table and function intact pending investigation. The previous engine may assign the first member and update multiple conversations.

## Team inbox and campaign release • migrations 058–060

### Operator guide

- In Automations, choose **Assign conversation → Fewest open and pending chats**. This counts both statuses across all channels, including assigned restricted work, for each owner, admin or agent. Rotation breaks ties. Presence, shifts, capacity and team skills are not part of this count. Existing assignments are preserved unless an explicit agent was requested. All automatic assignment modes skip restricted chats.
- In the conversation status menu choose **Restrict inbox access**. Admins and the assigned agent can read the thread through authenticated inbox queries. An unassigned restricted chat is admin-only. Admins can restore workspace access. Open tabs check the active conversation again when they become visible and every 15 seconds while visible. The control does not revoke data already downloaded or cover contact records, retained exports, privileged service integrations, AI or external systems. Review those access paths independently.
- On the broadcast detail page, inspect scheduled retries, uncertain deliveries and opt-outs. An explicit provider throttle can defer a recipient for 2, 8 and 30 minutes. Actual sends wait for the next worker run. Timeouts or ambiguous receipts stay held to avoid duplicate delivery. Check provider history before reconciliation. Never bulk-clear dispatch timestamps. A support operator must verify the outcome of a held send before any database repair.
- Exact WhatsApp customer text STOP, STOP ALL, STOPALL and UNSUBSCRIBE suppresses future broadcasts for the normalized number in that workspace. This is a negative list, not evidence of consent. An ordinary reply never opts the number back in. The historical import uses the current contact phone. Review changed phone numbers, deleted contacts and any previous opt-in records separately. There is no self-service reactivation flow in this release.

### Deployment checks

1. Pause broadcast starts and scheduled campaign workers, drain in-progress sends and take a database recovery checkpoint. Apply 057 if needed, then 058, 059 and 060 in order. Allow the historical opt-out scan to finish and verify the API schema refresh before restarting any workers. The older sender does not enforce suppression or delivery holds. Never run both versions of the sender concurrently.
2. Use an isolated workspace to verify the installed app role can see a permitted thread and loses access on reassignment. Test the connected storage and external integrations independently. Enable a test rule only after every worker supports the new strategy.
3. Run bash tests/routing-race.sh with the local PostgreSQL test image. Run the unit suite, build and Chrome fixtures. Verify a consented test campaign with a controlled account, then reconcile provider receipts and delays before enabling customer sends.
4. On rollback, keep the database protections and disable campaign processing until the replacement respects suppressions and holds. Disable least-busy rules before moving to a worker that cannot interpret them.

## Shift routing and workspace access • migrations 061–062

**Settings → Members → Availability and shifts** lets owners and admins set one weekly interval per member, a time zone, a maximum open and pending chat count and up to 25 skills. An agent can switch their own availability without modifying the other fields. An overnight shift belongs to its starting day. Matching start and end times mean the entire selected day. This is a scheduling control independent of presence heartbeats. Configure anyone who should not receive automatic assignments, including owners. Without a schedule, an eligible teammate remains available with no cap and no skills.

**Automations → Assign conversation → Required skill** takes one optional label. Matching is exact after trimming and lowercasing. Automation checks shift, capacity, availability and the skill even when a specific agent is requested. With no match, it skips assignment and preserves existing ownership. A shift change alone does not re-run an earlier rule. Manual assignments are separate.

**Settings → Login & security → Workspace access** is owner-only. IP networks cover authenticated PostgREST data requests for the active workspace. These rules do not block loading the public site, Cognito authentication, background tasks, platform service-role operations, external API keys or Meta webhooks. IP changes do not erase previously rendered data. Keep a verified recovery procedure for an owner whose public network changes.

Phone masking applies to agents and viewers in the active workspace. It covers structured phone fields, nested display data, ordinary number patterns in text, browser exports, polling alerts and JSON responses for conversations, flow history, quick replies and automations. Owners and admins retain full access. The same switch masks contact data in v1 contacts, conversations, broadcasts and messages for **all API keys**, and masks outgoing event data before webhook signing. Use contact UUIDs for integration joins. Check dependent integrations before enabling. JSON writes containing the six-bullet placeholder are rejected on protected routes to avoid replacing original values.

This is display protection. Free-text matching can hide long reference numbers and miss encoded, split or obfuscated numbers. It cannot remove information in attachments, audio, images, downloaded files, existing notifications, or previously cached records. Reload active sessions after changing the policy. Internal delivery, AI processing, privileged operators and provider traffic still require separate controls. Do not rely on masking to prevent inference through searches.

### Service reporting

Dashboard → Team performance filters the latest 20,000 messages in the rolling 7, 30 or 90 day window by channel. The cap is applied before filtering. Daily activity and daily CSV use UTC dates with activity. One customer request starts with the first unanswered inbound message. A sent, delivered or read agent or bot reply closes that request. The on-time fraction uses answered requests only, while overdue counts open requests older than the selected target. Daily response counts follow the request date, outbound volumes follow send date. The operator table retains its fixed five-minute benchmark. These are windowed metrics, not historical snapshots of the entire inbox.

### Rollout and recovery

1. Apply migrations through 060 first. Apply 061, 062 and 063 before deploying the new application. Preserve existing grants and verify the real database roles with tests/routing-race.sh. Both settings are opt-in.
2. Roll out the application **and** the ECS template changes together. An image-only rollout will not configure the gateway. Keep task ingress restricted to the ALB, client ports off, forwarding in append mode and no proxy in front of the ALB. Otherwise do not enable ATIRA_TRUST_PROXY=alb-append. The final address appended by the ALB is signed into the short-lived database token. Never accept a caller-supplied identity header as an alternative.
3. Set PGRST_DB_PRE_REQUEST=public.check_workspace_access on PostgREST. Test with bash tests/workspace-gateway.sh using a disposable offline Docker network. Confirm allowed and denied requests against staging, including an owner and agent, before configuring any real allowlist. Test the mask header on GET, POST and PATCH. Do not remove the hook while workspace restrictions are active.
4. Include the owner's current public IP and a separate trusted recovery network. Use CIDR notation for ranges. Empty lists disable IP filtering. On lockout use an audited operator recovery with the verified workspace ID and owner approval. Restore only that workspace's previously authorized networks. Do not disable the global hook.

## WATI comparison after 126eae0

This pass compares the public [plan features](https://www.wati.io/pricing/), [inbox](https://www.wati.io/shared-team-inbox/), [favorites guide](https://support.wati.io/en/articles/11463017-how-to-mark-contacts-as-favorites-in-wati) and [campaign analytics](https://support.wati.io/en/articles/11463454-how-to-view-campaign-analytics) with the local CRM. Public descriptions do not establish implementation equivalence.

| Workflow | Available in this revision | Remaining limits |
| --- | --- | --- |
| Prioritize conversations | Star a contact, filter favorites, sort by age or unread count, filter last activity by local date and save up to 20 views. | Per browser, workspace and user. No cross-device sync. Search and company values are excluded. Filters operate on the loaded conversations. |
| AI editor | More → AI editor and summary. Rewrite for tone, length or grammar, translate, undo an edit or get a private brief from recent text messages. | Uses the existing AI plan, credits, channel model and 24-hour assistance window. No automatic send or permanent summary. No live AI call during local tests. |
| Campaign performance | Compare creation dates in UTC, template and daily audience, sends, deliveries, reads, replies and failures. Export campaign rows or grouped failure reasons. | Status counters reflect current recorded events. No conversion attribution, cost, revenue or link tracking inferred from a read receipt. |
| Analyze recipients | Search visible recipient fields and errors. Filter by delivery, engagement, retries, opt-outs or uncertainty. Export all matching rows. | CSV is for review. A segment is not new marketing consent. Retry controls remain campaign-wide. Database pages are read in batches of 500 and accumulated in memory. Changes during an export can require refreshing. |

### Open work by dependency

- [Channels](https://www.wati.io/omnichannel-inbox/) includes TikTok, RCS, email and live webchat. Atira's web widget opens WhatsApp. Additional transport adapters, identity reconciliation and channel-specific delivery tests are outstanding.
- [Commerce and integrations](https://www.wati.io/integrations-library/) include Shopify, HubSpot, Salesforce, Zoho and Google Sheets. The public API and event webhooks do not establish native connector support. Consent-aware sync, credential rotation, replay and reconciliation need separate tests.
- [Calling](https://www.wati.io/whatsapp-business-calling/) still requires a staged live caller, verified audio and hangup handling. No calling activation is part of this change.
- AI quality scoring, internal knowledge chat, natural-language agent creation, campaign click tracking and conversion events remain separate work. Verify approved Meta permissions, SMS or messaging eligibility where applicable, billing, external signup and provider callbacks before launch.

## WhatsApp commerce beta (migration 064)

This increment connects a pre-linked Meta catalogue with a Shopify storefront. It does not provision the Meta catalogue, synchronize inventory continuously or process card payments inside the CRM. The existing CRM subscription and AI wallet remain separate from shopping.

### Setup and verification

1. Apply migration 064 after migrations through 063. Confirm that authenticated and anonymous roles cannot read commerce tables, and the server role can. Run `bash tests/commerce-db.sh` against the local disposable PostgreSQL fixture. Keep the deployment's encryption key stable.
2. An owner or admin opens Commerce and enters the shop's permanent myshopify.com domain and the catalogue ID linked to the workspace's WhatsApp number. Each workspace supports one store. Existing shop domains cannot be reassigned in the interface.
3. Create a Shopify JSON order creation webhook using the exact HTTPS callback displayed for this workspace. Enter the signing secret in the private field. The server encrypts it and never returns it. Leave the field empty to retain the key during edits. Test the webhook on a staging store before enabling agent sends.
4. Enter a product handle to import available variants from the public [Shopify Product API](https://shopify.dev/docs/api/ajax/reference/product), or enter the mapping manually. Redirects, private storefronts and unsupported handles can require manual entry. Confirm the Meta retailer ID for each suggested SKU. Save up to 200 unique mappings.
5. In an authorized test conversation, send a product card and submit a WhatsApp order from the customer's device. All line items must match the same catalogue and mapping. Check the resulting commerce cart, review the quantities, and send a [Shopify cart permalink](https://shopify.dev/docs/apps/build/checkout/create-cart-permalinks). Shopify determines the actual inventory, price and final checkout. Confirm the Atira cart attribute survives checkout and appears in the signed order payload.
6. Verify that a [signed Shopify webhook](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries) with the right shop, cart attribute and exact purchased variants and quantities changes the cart to ordered. This is order creation, not proof of payment. Shopify test orders, mismatched quantities, changed items and missing attribution do not automatically match. Test those paths with fixtures and close unmatched carts manually after checking the store.
7. After an hour, unconfirmed links enter the review queue. This measures elapsed time since sending the link, not a storefront abandonment event. Check for orders in Shopify and confirm affirmative consent before sending a reminder. A single reminder is allowed, only inside the 24-hour customer window. Opt-outs block all commerce messaging. An ambiguous send remains held for manual verification. A message already submitted to Meta cannot be recalled.

Only agents or higher with an active plan can use commerce actions. Recent results cover up to 200 carts across 100 visible open WhatsApp conversations. Recovery is agent initiated. No automatic marketing outside the service window, refunds, native payment reconciliation or recovery of unrelated storefront checkouts are included. The unsupported case of an unmapped WhatsApp order should be handled manually in the inbox. Verify real provider traffic and permissions before releasing the beta.

## Commerce operations and contact exports (migration 065)

This revision extends the initial 064 beta. Apply 064 and 065 before updating the service. The earlier manual-only recovery and refund limitations change as described here. All the new controls are under Commerce.

### Inventory, payments and refund controls

1. Configure the catalogue and signed order webhook first. The owner can then connect a Shopify Admin API access token for that exact shop. Use product and inventory read access, order read access for reconciliation, and grant order write access only if enabling real refunds is intended. The encrypted token is stored server-side. Rotate it through Replace token. Disconnect removes it and stops automatic stock refreshes.
2. The initial sync queries mapped Shopify variants. The authenticated automation scheduler processes up to three stores per invocation, targeting 15-minute intervals. Stale, missing or failed inventory blocks sends for connected stores. The sync does not update the Meta catalogue or reserve inventory. Check Shopify availability and checkout before launch.
3. For an attributed order, Reconcile payment reads the Shopify financial status, total and cumulative refunds. It checks the cart attribute, variant IDs and quantities. This is an on-demand snapshot. Reconcile again after settlement. This does not reconcile bank deposits or CRM subscription billing.
4. Only owners can submit a full refund after reconciliation. The server reloads the order and checks for a single eligible paid transaction, matching currency and refundable balance, no cancellation and no earlier refund. The confirmation requires entering the exact amount. A database claim and Shopify idempotency key guard repeat submissions. If the response is uncertain, verify the transaction in Shopify before any further action. The CRM blocks resubmission. No partial refunds, customer notification or restocking are included. Use Shopify for those workflows. No real-money operation is part of the local test suite.

### Automated reminders

Owners and admins schedule one reminder per waiting cart after verifying marketing consent. Choose an approved marketing template with exactly one {{1}} checkout URL placeholder, STOP instructions, no header and no buttons. Delivery is due an hour after checkout or one minute after scheduling if overdue. The existing authenticated automation scheduler examines up to five due carts per invocation. It checks the subscription, manager membership, catalogue revision, stock, phone, customer reply window, recent replies, template and opt-outs. The claim requires the same waiting cart with no recorded order. Ambiguous sends are held. A delayed or missing order webhook can leave Atira unaware of an order. Validate callback delivery and scheduler health in staging before enabling. Closing, cancelling or recording an order cannot recall a message already submitted to Meta.

### Contact exports

Administrators select a named contact with email from the latest 200 contacts with an email field. Confirm that sharing name, email and phone with the destination is permitted. Each operation uses a supplied access token for that request only. No OAuth refresh, inbound sync, bulk export or automatic retries. Check the destination before repeating an uncertain operation.

| Destination | Setup and behavior |
| --- | --- |
| [HubSpot](https://developers.hubspot.com/docs/api-reference/crm-contacts-v3/batch/post-crm-v3-objects-contacts-batch-upsert) | Contact write access. Upsert by email. |
| [Salesforce](https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/dome_upsert.htm) | Enter the My Domain hostname only. Configure a unique external ID text field Atira_ID__c on Contact. Upsert by Atira contact UUID. |
| [Zoho CRM](https://www.zoho.com/crm/developer/docs/api/v8/upsert-records.html) | Provide the regional suffix and an access token with Contacts write access. Match on Email. |
| [Google Sheets](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append) | Supply a spreadsheet ID and write-capable token. Create a tab named Atira. Columns A through D receive contact ID, name, email and phone as raw values. Each submission appends a row. |

Run bash tests/commerce-db.sh on Docker and npm test. To replay the visible walkthrough, start the local production build at 127.0.0.1 port 3168, then run ATIRA_SHOW_COMMERCE=1 npm run test:ui. The Chrome profile and provider responses are synthetic. Real provider permissions, credentials, network delivery and settlement remain to be verified.

### Persistent contact connections

Workspace owners can also use Commerce → Two-way contact sync. Apply migration 066 once after migration 065. Register the HTTPS callback `https://chat.atiralabs.com/api/commerce/connections/callback` for production or the corresponding APP_URL on staging. Use a different app registration and credentials per environment.

Store CONNECTOR_OAUTH_JSON as a **string** in the ECS runtime secret. Its JSON object maps each configured provider label to an object with clientId and clientSecret. Omit providers that are not configured. Set the stack parameter EnableConnectorOAuth to true only after saving this secret. Keep ENCRYPTION_KEY stable. Make sure the existing authenticated automations cron runs regularly. Never log callback query strings.

| Provider key | Registration and pairing |
| --- | --- |
| [HubSpot](https://developers.hubspot.com/docs/api-reference/legacy/authentication/manage-oauth-tokens) | Deploy the project in `integrations/hubspot` with the HubSpot CLI. The app requests OAuth and read/write on CRM contacts. Check Distribution for the developer policy before testing. Pair by numeric record ID. |
| [Salesforce](https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/intro_understanding_web_server_oauth_flow.htm) | Production login with API, refresh token and PKCE. Pair a 15 or 18 character Contact ID. OAuth accepts standard My Domain and Developer Edition (`.develop.my.salesforce.com`) instances. Configure the [external client web server flow](https://help.salesforce.com/s/articleView?id=xcloud.configure_web_server_flow_for_external_client_apps.htm&language=en_US&type=5). |
| [Zoho](https://www.zoho.com/developer/oauth/web-server-apps/get-authorization-code.html) | Enable Contacts READ and UPDATE and offline consent. Select the matching US, India or EU region and enter the numeric contact ID. |
| [Google Sheets](https://developers.google.com/identity/protocols/oauth2/web-server) | Enable Sheets API and offline consent with the spreadsheets scope. Prefer an account with access only to the intended spreadsheet. Use the Atira tab with unique Atira UUIDs in A, plain names in B and plain emails in C. Avoid sorting or changing rows during sync. |

Link existing records with matching normalized name and email. Each run compares both records with their last shared fingerprint. Resolve conflicts by matching fields manually and pressing Sync now. An import changes only the Atira name and email. An export splits the full name at the last space for CRM providers. Sync never creates or deletes contacts. One contact linked to multiple providers may pass changes between those providers. Confirm authorization before linking.

Each cron invocation considers the oldest 40 due pairs, processing at most four connections and one pair per connection. Rechecks become eligible after 15 minutes. Monitor backlog before expanding beyond small workspaces. Sheets reads the entire A–C range per check. Concurrent provider edits between read and write can still race. Use a sandbox for the first round trip, force refresh, test revocation and verify both accounts after unlinking. Disconnect removes local credentials and mappings. Revoke access in the provider account separately. The Chrome fixture simulates provider responses and does not perform an OAuth grant.


### Live connector regression checks

1. Use an owner workspace and a synthetic contact with no customer phone or email. Use a separate contact per provider for independent tests. Exclude test records from campaigns.
2. In Commerce, select the provider and authorize its dedicated OAuth client. Return to Commerce and reload to confirm the link persists.
3. Select the matching record and run Link and sync. Confirm Matched. If either side starts with different values, reconcile manually before testing.
4. Change the name at the provider and press Sync now. Verify Import, then reload Atira Contacts and read the saved name.
5. Restore the original name in Atira and run Sync now. Verify Export and read the provider record independently. Confirm the phone was unchanged.
6. For scheduled verification leave both sides untouched, reload Commerce after the next eligible pass and verify Matched with a later timestamp. Record the scheduler and token renewal checks separately from manual sync.
7. Keep only approved links. Unlink the synthetic pair when retiring the test. Leave credentials and authorization links out of test evidence.

## Live connector evidence, 1 January 2027 IST

The owner workspace completed manual two-way contact tests with Google Sheets, Zoho, HubSpot and Salesforce. For HubSpot QA37 and Salesforce Developer Edition QA38, the starting names matched. A provider-side rename appeared in Atira Contacts after import. Restoring the name in Atira and exporting restored the original on the reloaded provider record. No messages were sent. The HubSpot installation is unlisted and the Salesforce app is local to the test org.

This evidence covers linked test records. It does not establish public installation, credential renewal after expiry, automatic creation of unlinked contacts, arbitrary field mapping or bulk synchronization. Keep [WATI's automatic Salesforce creation and update workflow](https://support.wati.io/en/articles/16553156-understanding-wati-salesforce-synchronization) separate from the existing opt-in pair scheduler.

## Connector creation and batches (067)

Apply 067 alone after 066 and reload PostgREST before the new application. The migration is additive. Automatic rules start disabled. Keep them disabled for production customers until the owner has reviewed the provider, field mapping and consent. Use a dedicated test domain for a rule test. Clearing a rule stops future enrollment. Already linked contacts continue to synchronize. Unlinking leaves records at both ends.

Owners can select 1–50 contacts from the latest 200 with email, or queue up to 50 visible links for scheduled comparison. The scheduler handles one pair per selected connection per pass. Check Created and then Matched after a fresh sync. Pending records marked Review creation require checking the destination by email before unlinking and retrying. A stuck Creating state may indicate an interrupted provider response. Verify the remote record before any manual recovery. Never infer a link from an email alone.

New pairs retain a mapping preset. Standard splits on the final space for CRM first and last names. Alternate puts the complete name in the last name field and clears first name on export. Sheets uses A for identity and either B/C for name/email or B/C for email/name. Map consistently with the sheet. Phone numbers and custom fields are outside this sync. Zoho needs Contacts.CREATE and ZohoSearch.securesearch.READ in addition to READ and UPDATE. Renew requires a readable linked contact from the original organization.

## Custom field sync and workspace batches (068, pending rollout)

Apply 068 after 067 before enabling this build. Drain old sync workers before saving custom mappings. Older workers do not include custom fields in their comparisons. Do not roll back while mapped jobs are active without pausing the scheduler and preserving mapping baselines.

In Commerce, the connecting owner can map up to 20 workspace text fields to existing provider text properties, each up to 4,096 characters. Use the HubSpot internal property name, Zoho API name, Salesforce custom API name ending in __c (or Title, Department, Description or MailingCity), or one unique Sheets column D–Z. Verify writability in the destination first. Atira does not provision remote properties. An unmapped field is ignored. A mapped empty string may clear the destination. Missing CRM properties stop the sync. Sheets updates use RAW on mapped cells only.

New links and batches snapshot the selected custom fields. Apply custom fields on an existing link to replace its custom mapping while retaining name format. This resets comparison history. Align differing values manually before resuming. A changed field on both sides produces a conflict. Deleting a mapped definition stops sync until the mapping is corrected.

Workspace batches have no fixed total record count. The latest 200 records remain available for quick selection, sent in requests of 50. For larger audiences use Queue contact creation with an exact domain or explicitly confirm all eligible contacts. Queue all links includes every page, regardless of the current search. A scan processes 250 rows per scheduler pass and resumes from the last committed ID. Stopping a scan leaves already queued work intact. Queued is not a delivery acknowledgement. The scheduler checks up to four connections and twenty pairs per connection per pass, with a time budget for starting additional work. Provider quotas, response times and database capacity still apply.

Pre-release checks include an offline PostgreSQL fixture of 1,201 eligible contacts, mocked connector reads and writes, and local Chrome simulations. Test real property permissions and provider throttling in an isolated workspace before broad rollout. The release 38 provider checks only covered base mappings.

### Automation filters and broadcast insights (deployment pending)

Choose All or Any in the automation builder. Combine up to ten message, company, email domain or business hours checks. An overnight shift belongs to its starting weekday in the chosen time zone. Preview assumes the trigger matched and uses temporary sample values. It sends nothing. On dispatch the engine checks the workspace contact and uses the stored company and email. Invalid filters block execution. Existing triggers without filters retain their behavior.

Compare a UTC date range with the preceding period of equal length. Template results group by language and use combined counts for rates. The activity chart shows up to 30 active days. Open a broadcast for delivery, read and reply times measured from send. Each metric excludes missing, invalid or negative intervals independently. Timing exports use seconds. A missing receipt does not count as a zero-second response.

Run npm test and npm run typecheck. With the local development server running, use ATIRA_SHOW_INSIGHTS=1 npm run test:ui for the focused Chrome walkthrough with simulated data. Live channel delivery and provider timestamp quality require separate checks.

### Recurring schedules and retargeting (deployment pending)

Apply migration 069 before enabling schedules. The authenticated automation cron must run at least every five minutes. Choose Time-Based, local time, time zone, weekdays and an audience tag. Confirm permission before activation. Legacy cron strings stay dormant. A pass within 15 minutes of the selected local time snapshots the audience once per local day. Missed wall times during a daylight saving jump are skipped. The repeated hour runs once. Avoid activating during the start window unless an immediate run is intended.

Each pass claims up to 50 contacts and stops starting new work after 20 seconds. Claims expire from eligibility six hours after the snapshot. Claims are at most once. A crash after claiming can lose a delivery. A paused schedule can resume remaining eligible work before expiry. Only eligible phone contacts qualify. Template sends need a WhatsApp conversation. Use broadcast scheduling for high-volume delivery. Monitor worker capacity and run logs before enabling customer traffic.

In a new broadcast choose Retarget a campaign and select a sent source. Counts use available receipts. Missing receipts do not prove a message was ignored. Contacts are deduplicated and excluded tags are subtracted. Queuing snapshots the segment. Later replies do not remove recipients from that snapshot. The delivery worker checks opt-outs. Estimates can exceed actual sends.

Run bash tests/schedules-db.sh for an isolated PostgreSQL check. Use ATIRA_SCHEDULES=1 npm run test:ui against the local test server on port 3168 for a Chrome walkthrough with synthetic data.

### Campaign spend and Shopify attribution (070, deployment pending)

Workspace owners and administrators can open a started broadcast and expand Spend and Shopify conversions. Enter the total invoice amount for this campaign in its billing currency. This is a reporting entry only. It neither reads the Meta invoice nor debits the wallet. A second manager editing an older version must refresh before overwriting newer figures.

A Shopify cart linked to an order is credited to the most recent WhatsApp delivery to the same workspace contact on or before cart creation. Choose 1, 7 or 30 elapsed days. A tie uses the highest campaign UUID. Deleted or subsequently merged contacts and late receipts can change the results. No click or causal relationship is implied. Only Atira-linked carts are counted. Net revenue subtracts recorded refunds from order totals and does not represent profit. Costs per reply and delivery use broadcast totals. Currency groups are never added together. Unconfirmed payments or refunds suppress order cost and revenue multiples. Reconcile payments in Commerce before interpreting the export. CSV includes the oldest stored reconciliation timestamp per currency.

Run migration 070 outside an enclosing transaction for its concurrent index. Run bash tests/returns-db.sh locally for isolated PostgreSQL attribution checks. Use ATIRA_RETURNS=1 npm run test:ui with the development server on port 3168 for the simulated Chrome walkthrough. Before rollout, verify real order reconciliation and invoice inputs on a designated test workspace.

### Search within an inbox conversation (deployment pending)

Open a WhatsApp, Instagram or Messenger conversation and choose Search this conversation. Search loaded text and template names, filter by sender, message type and inclusive local dates, then use Enter or Shift+Enter to move through matches. Escape closes search. Search uses the messages already visible to the workspace user. It cannot retrieve unloaded history. No search text is sent to an external provider. Use ATIRA_THREAD_SEARCH=1 npm run test:ui to run the three local channel fixtures.

### Automatic WhatsApp spend and button reporting (071, deployment pending)

Apply migration 071 without an outer transaction, after 070. Keep the authenticated automation cron running. A service-role receipt with a Meta message ID and send timestamp queues the connected WhatsApp Business Account and synced template ID for the UTC send date. The migration also queues eligible sends from the past seven days with a known connection start. Sync templates before sending. A renamed or replaced template does not redirect existing queued work.

The first collection is due at 00:15 UTC after the send day. Each cron pass leases up to four template-days. The worker requests Cloud API template analytics with the existing workspace credential. It checks subscription status and connection ownership first. It retries temporary errors after an hour and normally refreshes every four hours through day seven. Refresh report reads the saved snapshot. This release does not enable insights, change Meta permissions or modify links. See [Meta analytics](https://developers.facebook.com/documentation/business-messaging/whatsapp/analytics) for account eligibility, confirmation, metric availability and the click observation window.

Owners and admins can expand Spend and Shopify conversions on a started broadcast. The report compares daily sent and delivered totals with the campaign's receipts. A collision, incomplete day or mismatched count suppresses campaign attribution. Use a dedicated template on each UTC send date for the clearest reconciliation. Matching totals are an attribution estimate. The data cannot identify individual clickers or prove a customer clicked before purchasing. Click tracking covers reported template buttons, excluding ordinary body links. URL clicks, unique clicks per button and day, and quick replies remain separate. Missing data stays unavailable. Meta spend uses the account currency. Mixed currencies are not added. A manual invoice overrides the Meta estimate for returns, while the Meta panel preserves the original estimate and cost per URL click.

Run bash tests/meta-days-db.sh for isolated PostgreSQL checks. With the app at 127.0.0.1 port 3168, run ATIRA_RETURNS=1 npm run test:ui for synthetic Chrome tests. Before production, verify a dedicated test send, delivery, click, next-day collection, and totals against WhatsApp Manager. Never enable insights for a customer without their authorization.
