# Cognito confirmation and password recovery emails

Atira CRM uses Amazon Cognito User Pools for sign-up, sign-in, confirmation, and password recovery. The app uses one-time codes entered on its own pages; it does not rely on Supabase callback links.

## Configure email delivery

For production volume, verify a sending identity in Amazon SES in the same AWS region as the user pool (`ap-south-1`), configure its DNS records, and request SES production access if the account is still in the SES sandbox. In Cognito, set the user pool email configuration to use the verified SES identity and configure a monitored From address. Cognito's default email sender is suitable for limited testing and has stricter sending limits.

The user pool created by `infra/aws/ecs-fargate.yml` automatically sends an email confirmation code when a user signs up. The user enters it at `/signup`. Password recovery sends a code that the user enters at `/forgot-password` with a replacement password. These flows require no redirect allow-list.

## Validate before launch

1. Sign up with an address you can access and confirm the message arrives with the expected sender and brand.
2. Enter the code and sign in; verify the account and initial workspace are created.
3. Use Forgot password, confirm the recovery code, then sign in with the new password.
4. Inspect Cognito CloudWatch metrics and SES reputation/bounce metrics; configure alerts for delivery failures and account throttling.

Never ask users to share confirmation or recovery codes with support. Do not log codes or passwords.
