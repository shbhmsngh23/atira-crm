import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'How Atira CRM collects, uses, stores, and protects information.',
  robots: { index: true, follow: true },
}

const sections = [
  {
    title: 'Information we process',
    body: [
      'Atira CRM processes information needed to provide the customer relationship management service. This can include workspace and team member names, email addresses, authentication identifiers, contact details, conversation content, message delivery metadata, notes, tags, files, and configuration data entered by workspace users.',
      'When a workspace connects WhatsApp, Instagram, or Facebook assets, Atira CRM receives the identifiers, profile and business asset information, access tokens, and webhook events needed to connect those assets and operate the inbox. We encrypt connected Meta access tokens before storing them.',
      'We also process service diagnostics, security events, and basic technical information such as browser, device, and request data needed to secure and operate the service.',
    ],
  },
  {
    title: 'How we use information',
    body: [
      'We use information to authenticate users, provide workspaces and shared inboxes, display and deliver messages, synchronize connected business assets, provide customer support, prevent abuse, maintain security, troubleshoot service issues, and meet legal obligations.',
      'If a workspace administrator enables AI features, relevant conversation history and knowledge base content may be sent to the AI provider and model selected by that workspace to draft or generate replies. AI use is optional and controlled by the workspace. The workspace administrator is responsible for configuring the feature and reviewing generated content.',
    ],
  },
  {
    title: 'Service providers and sharing',
    body: [
      'We use Amazon Web Services for hosting, authentication, database, and file storage functions. We share message and asset data with Meta when needed to deliver messages, receive webhook events, or connect assets selected by a workspace. If an administrator enables an AI provider, the relevant inputs are shared with that provider to generate the requested output. Payment information may be processed by the payment provider displayed during checkout.',
      'We do not sell personal information. We do not share information with third parties for their own advertising. Providers process information to deliver services to Atira CRM under their own terms and privacy notices.',
    ],
  },
  {
    title: 'Storage, security, and retention',
    body: [
      'Atira CRM is configured to use AWS infrastructure in the Mumbai region for application hosting and primary data storage. We use access controls, encrypted connections, and encryption for connected Meta access tokens. No internet service can guarantee absolute security.',
      'We retain workspace information while needed to provide the service and meet operational or legal requirements. Workspace administrators can disconnect Meta assets and request account or data deletion. Some information may remain in protected backups or records required for security, dispute resolution, or legal compliance until those records expire or the requirement ends.',
    ],
  },
  {
    title: 'Your choices and requests',
    body: [
      'Workspace administrators can manage members, connected channels, and AI settings in the product. You can revoke an app’s access through Meta’s settings. To request access, correction, export, or deletion of information, contact the workspace administrator or email privacy@atiralabs.com. We may need to verify your identity and your authority to make the request.',
      'If you are a customer messaging a business that uses Atira CRM, that business controls the conversation and contact data in its workspace. Please contact that business to exercise rights concerning information it controls. Atira Labs acts as a service provider for that workspace.',
    ],
  },
  {
    title: 'Cookies and account security',
    body: [
      'The service uses browser storage and cookies required for sign-in, session security, and user preferences such as language or appearance. Blocking these technologies may prevent sign-in or parts of the service from working.',
    ],
  },
  {
    title: 'Children and policy updates',
    body: [
      'Atira CRM is a business service and is not intended for children. We may update this policy as the service changes. The latest version will be published on this page with its effective date.',
    ],
  },
]

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-background px-5 py-12 text-foreground sm:px-8">
      <article className="mx-auto max-w-3xl">
        <Link className="text-sm text-primary hover:underline" href="/">
          Atira CRM
        </Link>
        <header className="mt-10 border-b border-border pb-8">
          <p className="text-sm font-medium uppercase tracking-[0.16em] text-primary">
            Legal
          </p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight">
            Privacy Policy
          </h1>
          <p className="mt-4 text-sm text-muted-foreground">
            Effective date: December 13, 2026
          </p>
          <p className="mt-5 leading-7 text-muted-foreground">
            This policy explains how Atira Labs (“Atira Labs,” “we,” or “us”)
            handles information when you use Atira CRM. The business that
            creates a workspace controls the information it adds and receives
            from its customers.
          </p>
        </header>

        <div className="divide-y divide-border">
          {sections.map((section) => (
            <section className="py-7" key={section.title}>
              <h2 className="text-xl font-semibold">{section.title}</h2>
              {section.body.map((paragraph) => (
                <p className="mt-3 leading-7 text-muted-foreground" key={paragraph}>
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>

        <footer className="border-t border-border py-7 text-sm leading-6 text-muted-foreground">
          <p>
            Privacy contact:{' '}
            <a className="text-primary hover:underline" href="mailto:privacy@atiralabs.com">
              privacy@atiralabs.com
            </a>
          </p>
          <p className="mt-2">
            For Meta-related data deletion instructions, see{' '}
            <a className="text-primary hover:underline" href="/data-deletion">
              Data Deletion
            </a>
            .
          </p>
        </footer>
      </article>
    </main>
  )
}
