# Facebook Messenger connection

Customers connect a Facebook Page from Settings → Messenger with Facebook Login for Business. Atira CRM exchanges the one-time login code server-side, lists the Pages the customer selected, stores the Page access token encrypted, and subscribes the Page to the app webhook. The customer never handles Page IDs or tokens.

## Meta app configuration

1. Add Facebook Login for Business to the Atira CRM Meta app and create a General configuration that lets the user select a business and Facebook Page. The same Page/Instagram configuration may be used in the guided business asset connection when it requests all required scopes.
2. Request `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`, `pages_messaging`, and `business_management` where Meta allows them for the selected login configuration. Page access tokens must come from a person with the Page's messaging task; `pages_messaging` is required for messages and `pages_manage_metadata` is needed to install the app's webhook.
3. Complete Meta App Review and Advanced Access for permissions required by customers outside the app's roles. The user's own role can test in development mode but does not mean production customers can connect.
4. Set the configuration ID as `META_MESSENGER_CONFIG_ID`. On AWS, provide it as `MessengerLoginConfigId`; for the Page/Instagram asset connection, provide the compatible General configuration through `BusinessConnectConfigId`. These are public identifiers, not secrets. WhatsApp Embedded Signup is a separate flow and configuration.
5. In Meta App Dashboard → Webhooks, subscribe the **Page** object to `messages` and `messaging_postbacks` with callback `https://<your-domain>/api/messenger/webhook` and the app's `META_WEBHOOK_VERIFY_TOKEN`.
6. Deploy the app and apply database migrations 053 and 054. The customer then signs in at Settings → Messenger and selects their Page.

Messenger support in the inbox is text-only. Replies follow Meta's messaging window and policy. Meta must approve the app and each Page owner must grant the requested access.
