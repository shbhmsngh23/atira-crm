# Docker images

The app image uses Next.js standalone output and runs as a non-root user. AWS deployments also build a self-hosted PostgREST image and a one-off database migration image. Follow [`aws-deployment.md`](./aws-deployment.md) to build and push all three images, provision Cognito/RDS/S3/ECS, and run migrations.

Build the app image locally with the public URL and locale embedded in the client bundle:

```sh
docker build \
  --build-arg NEXT_PUBLIC_SITE_URL=http://localhost:3000 \
  --build-arg NEXT_PUBLIC_APP_LOCALE=en \
  -t atira-crm:local .
```

Runtime values such as Cognito IDs, PostgREST JWT and database credentials, Meta secrets, and encryption keys must be injected through the runtime environment or a secret manager. Never put them in image build arguments or commit them to source control.

The migration image copies the repository's SQL files into the image. It runs only as a one-off task with access to the private RDS endpoint. The normal app image does not execute schema migrations on startup.

The app container does not run a scheduler. Configure an authenticated schedule for `/api/broadcasts/cron`, `/api/automations/cron`, and `/api/flows/cron` every minute, passing `x-cron-secret`. See `.env.local.example` for the shared secret.
