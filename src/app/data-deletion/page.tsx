import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Data Deletion',
  description: 'How to request deletion of information associated with Atira CRM.',
  robots: { index: true, follow: true },
}

export default function DataDeletionPage() {
  return (
    <main className="min-h-screen bg-background px-5 py-12 text-foreground sm:px-8">
      <article className="mx-auto max-w-3xl">
        <Link className="text-sm text-primary hover:underline" href="/">
          Atira CRM
        </Link>
        <p className="mt-10 text-sm font-medium uppercase tracking-[0.16em] text-primary">
          Privacy
        </p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight">Data Deletion</h1>
        <p className="mt-5 leading-7 text-muted-foreground">
          To request deletion of information associated with an Atira CRM
          account or connected Meta asset, email{' '}
          <a className="text-primary hover:underline" href="mailto:privacy@atiralabs.com?subject=Atira%20CRM%20data%20deletion">
            privacy@atiralabs.com
          </a>{' '}
          from the address associated with your account. Include your workspace
          name, the Meta asset or account you connected, and the information you
          want deleted. Do not include passwords or access tokens.
        </p>
        <h2 className="mt-8 text-xl font-semibold">If you are a workspace member</h2>
        <p className="mt-3 leading-7 text-muted-foreground">
          Contact your workspace administrator. Administrators can remove team
          members and disconnect WhatsApp, Instagram, or Facebook assets from
          workspace settings. You can also revoke Atira CRM’s access from your
          Meta account settings.
        </p>
        <h2 className="mt-8 text-xl font-semibold">What happens next</h2>
        <p className="mt-3 leading-7 text-muted-foreground">
          We will verify the request and its authority, then remove or
          de-identify information we control, subject to information needed to
          operate the workspace, resolve disputes, protect the service, or meet
          legal obligations. The business that owns a workspace controls its
          customer conversation data; customer end users should also contact
          that business directly. Protected backups may retain deleted data
          until their normal expiration.
        </p>
        <p className="mt-8 border-t border-border pt-6 text-sm text-muted-foreground">
          Read the <a className="text-primary hover:underline" href="/privacy">Privacy Policy</a>.
        </p>
      </article>
    </main>
  )
}
