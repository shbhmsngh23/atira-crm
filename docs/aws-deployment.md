# AWS deployment

Atira CRM is configured to run without a Supabase account or hosted Supabase project. The AWS stack in `infra/aws/ecs-fargate.yml` provisions Cognito for identity, private RDS PostgreSQL for application data, a constrained PostgREST sidecar for the existing query layer, S3 for media, ECS Fargate for the web app, and an HTTPS Application Load Balancer. All resources should be created in `ap-south-1` (Mumbai).

This is a minimum-spend single-task launch setup: one `0.5 vCPU / 1 GiB` app task, a `db.t4g.micro` single-AZ RDS instance, public-subnet Fargate tasks with no NAT Gateway, and an ALB. It does not provide multi-AZ failover or production-grade scaling. Set a billing alarm before launch; a budget is an alert, not a spend cap. The RDS instance and buckets have retain policies so deleting the stack will not delete customer data.

## Before deployment

- AWS CLI configured for the approved account and `ap-south-1`.
- An ECR repository and the app, PostgREST, and migration images pushed to it.
- At least two public subnets in different Availability Zones in the VPC, with internet routing.
- An ACM certificate for `chat.atiralabs.com` in `ap-south-1`.
- A Cloudflare DNS-only CNAME for `chat.atiralabs.com` after stack creation.
- A Secrets Manager JSON secret with the keys below.

Generate secrets locally; never commit them or pass them as Docker build arguments:

```sh
openssl rand -base64 48 # POSTGREST_JWT_SECRET
openssl rand -base64 36 # POSTGREST_DB_PASSWORD
openssl rand -hex 32    # ENCRYPTION_KEY
openssl rand -hex 32    # AUTOMATION_CRON_SECRET
```

The secret JSON must include these keys (optional billing credentials may be empty strings):

```json
{
  "POSTGREST_JWT_SECRET": "...",
  "POSTGREST_DB_PASSWORD": "...",
  "ENCRYPTION_KEY": "64-hex-characters",
  "META_APP_SECRET": "...",
  "META_WEBHOOK_VERIFY_TOKEN": "...",
  "META_EMBEDDED_SIGNUP_CONFIG_ID": "...",
  "META_INSTAGRAM_CONFIG_ID": "...",
  "AUTOMATION_CRON_SECRET": "...",
  "RAZORPAY_KEY_ID": "",
  "RAZORPAY_KEY_SECRET": "",
  "RAZORPAY_WEBHOOK_SECRET": ""
}
```

`META_APP_SECRET` is obtained in Meta for Developers → Atira CRM app → App settings → Basic. `META_WEBHOOK_VERIFY_TOKEN` is a separate random value used only for Meta's app-level webhook handshake. WhatsApp Embedded Signup and Instagram Login configuration IDs are Secrets Manager keys. The Facebook Login for Business configuration for Page and Instagram assets is supplied through `BusinessConnectConfigId`; the Messenger channel can use its own compatible configuration through `MessengerLoginConfigId`. Both are public configuration identifiers, not credentials. Atira Labs business verification is approved; Tech Provider onboarding, Meta App Review, and permission approvals are separate launch requirements for onboarding other businesses.

Meta exposes WhatsApp Embedded Signup as a separate Facebook Login for Business configuration from the General Page/Instagram login. `BusinessConnectConfigId` is for the General Page/Instagram flow; it cannot replace `META_EMBEDDED_SIGNUP_CONFIG_ID` or promise that WhatsApp assets will be returned by the same Meta popup. The product should guide customers through these two Meta flows without asking them to copy asset IDs or access tokens.

## Build and push images

Build from the repository root so the Docker context includes the SQL migration history:

```sh
docker build --build-arg NEXT_PUBLIC_SITE_URL=https://chat.atiralabs.com \
  --build-arg NEXT_PUBLIC_APP_LOCALE=en -t atira-crm:release .
docker build -f infra/aws/Dockerfile.postgrest -t atira-crm-postgrest:16.8 .
docker build -f infra/aws/Dockerfile.migrations -t atira-crm-migrations:release .
```

Push immutable image tags to ECR and provide all three image URIs to CloudFormation. Do not use mutable `latest` tags for a production release.

## Deploy the stack

Create the stack from `infra/aws/ecs-fargate.yml` with `AppImage`, `PostgrestImage`, `MigrationImage`, `VpcId`, `VpcCidr`, `PublicSubnets`, `CertificateArn`, `Hostname=chat.atiralabs.com`, and `RuntimeSecretArn`. The web service starts at desired count zero so the app cannot serve sign-ups before its database is initialized. Review the CloudFormation change set and expected AWS charges before execution.

Run the stack output `MigrationTaskDefinitionArn` once in the same VPC/subnets and with the stack's `MigrationSecurityGroupId` output. For example, substitute the stack outputs and subnet IDs here:

```sh
aws ecs run-task --region ap-south-1 --cluster <ClusterName> \
  --task-definition <MigrationTaskDefinitionArn> --launch-type FARGATE \
  --network-configuration 'awsvpcConfiguration={subnets=[<subnet-1>,<subnet-2>],securityGroups=[<MigrationSecurityGroupId>],assignPublicIp=ENABLED}'
```

The task applies `database/aws-bootstrap.sql` and then the ordered SQL migrations. Confirm its exit code is zero in ECS task status and CloudWatch logs. The migration task alone reads the RDS master password. The web task uses the `authenticator` login and the `POSTGREST_DB_PASSWORD` secret. After successful migration, set the service desired count to one using the stack's `ClusterName` and `ServiceName` outputs. Do not invite users or configure live Meta webhooks until this step succeeds.

Once migrations finish, create the DNS-only CNAME to the stack's `LoadBalancerDnsName` output. Verify the HTTPS site, Cognito sign-up/confirmation/password recovery, workspace creation, database isolation, media uploads, and webhook verification before inviting customers.

The public legal pages are `https://chat.atiralabs.com/privacy` and `https://chat.atiralabs.com/data-deletion`. Add the privacy URL in Meta App Settings → Basic and the deletion-instructions URL in the app's data deletion settings after the deployment serves these pages. The privacy contact address on those pages must be monitored before submitting the app for review.

## Operations and external services

- Configure Meta WhatsApp and Instagram webhook callback URLs as `https://chat.atiralabs.com/api/whatsapp/webhook` and `https://chat.atiralabs.com/api/instagram/webhook` after app review and webhook verification.
- Schedule `/api/broadcasts/cron`, `/api/automations/cron`, and `/api/flows/cron` once per minute with an authenticated scheduler sending `x-cron-secret`. The stack includes the scheduler Lambda. It uses GET and refuses redirects. Check queued broadcasts, pending automations and active flow runs before restoring a stopped schedule.
- Set Razorpay credentials only when billing is configured.
- Configure a verified SES identity and production sending access before relying on Cognito email delivery at scale. Cognito's default email sender is intended for limited testing.
- Set CloudWatch alarms for ECS desired/running task count, ALB unhealthy targets and 5xx responses, RDS storage/CPU/connections, and application errors. The template keeps 90 days of app logs.
- Inbox updates currently use browser polling in the AWS compatibility client; this is not equivalent to a managed websocket/presence service. Treat low-latency realtime and multi-instance presence as unfinished until an AWS WebSocket/SSE service is implemented and load-tested.

The stack retains RDS and S3 data on deletion. Backups and tested restores, security review, rate limiting across instances, incident response, and Meta production approval are required before calling the service fully production-ready.

### Application-only releases

When only the Next.js service changes, use the application build specification on the existing Mumbai builder after uploading the reviewed source archive. The archive must include both build specifications.

```sh
aws codebuild start-build --project-name atira-crm-image-builder --buildspec-override infra/aws/buildspec.app.yml --region ap-south-1 --profile atiralabs
```

Wait for a successful build. Verify the application image tag and digest in ECR against the build output. Change only AppImage in the CloudFormation update and inspect the change set before execution. Keep the existing PostgrestImage and MigrationImage values. Check the ECS rollout and production health after deployment.

Use the full build for changes to the PostgREST sidecar, migrations or their dependencies. The full build checks the build phase result before pushing any images. Do not deploy a partial release if any required image is missing.

### Verify an application release

Run `bash infra/aws/check-release.sh RELEASE_TAG` at the repository root, replacing RELEASE_TAG with the tag produced by CodeBuild. The default AWS profile is atiralabs in Mumbai. Override AWS_PROFILE if your read-only profile has another name.

The script checks the account, stack image, scheduler configuration, ECS rollout, task image, healthy targets and public HTTP responses. It returns nonzero while an old revision drains, even if CloudFormation already reports UPDATE_COMPLETE. Wait for ECS to finish and run again. A passing result does not exercise signed-in customer workflows, payments, or Meta message delivery.
