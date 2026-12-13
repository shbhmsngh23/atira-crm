# AWS backend setup

## Starting point

No Supabase account or project is connected to Atira CRM. Supabase references in the original source are legacy application code and SQL migration history; this setup does not export, resume, or migrate data from an external Supabase project. The AWS database starts clean and is initialized from the repository migrations.

## AWS service mapping

- Amazon Cognito User Pools handle sign-up, email confirmation, sign-in, password recovery, and web sessions.
- Amazon RDS for PostgreSQL hosts CRM data and the existing SQL functions and row-level security policies.
- A self-hosted PostgREST sidecar on ECS preserves the application's `.from()` query interface. It is an AWS-hosted compatibility service, not Supabase. A short-lived JWT maps verified Cognito identity to PostgreSQL claims; the database's row-level security policies remain the tenant boundary.
- Amazon S3 stores private chat media and avatars and flow assets.
- ECS Fargate, ALB, CloudWatch, and Secrets Manager provide app runtime, HTTPS ingress, logs, and secret storage.

## Initial database setup

The migration image contains `database/aws-bootstrap.sql` and the ordered SQL files in `supabase/migrations`. The bootstrap creates only the PostgreSQL compatibility schema and roles needed by the existing SQL. It creates a restricted PostgREST authenticator role; runtime PostgREST does not receive the RDS master password. Run the ECS migration task after the database is available and before accepting user traffic. It is safe to rerun only where each SQL migration is itself repeatable; review any failed partial migration before retrying.

There is no existing customer dataset to copy. Cognito users sign up fresh after deployment. New user identity records and workspace bootstrap are maintained by the AWS Cognito integration and database migration.

## Remaining launch work

The AWS infrastructure and conversion still require deployment and end-to-end validation. In particular, do not describe the service as production-ready until migrations have completed in the live RDS database, Cognito email delivery is production-configured, Meta app review and permissions are approved, recovery is tested, and database isolation and backups have been reviewed. Low-latency realtime/presence is still a separate AWS implementation task; the current UI uses polling.
