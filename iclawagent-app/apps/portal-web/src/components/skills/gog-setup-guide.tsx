import { ExternalLink } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const STEPS = [
  {
    n: 1,
    title: "Create a project.",
    body: (
      <>
        In Google Cloud Console, click the project dropdown at the top of the
        page &rarr; <strong>New Project</strong> &rarr; name it anything (e.g.,
        &ldquo;iClawAgent personal&rdquo;) &rarr; <strong>Create</strong>. Wait
        for the notification, then make sure the new project is selected in the
        dropdown.
      </>
    ),
    link: { href: "https://console.cloud.google.com/projectcreate", label: "Open project creation" },
  },
  {
    n: 2,
    title: "Turn on the Google services you picked.",
    body: (
      <>
        Go to <strong>APIs &amp; Services &rarr; Library</strong>. Search and
        click <strong>Enable</strong> for each service you selected in the form:
        Gmail API, Google Calendar API, Google Drive API, Google People API
        (Contacts), Google Docs API, Google Sheets API. Skip the ones you
        didn&apos;t pick.
      </>
    ),
    link: { href: "https://console.cloud.google.com/apis/library", label: "Open API Library" },
  },
  {
    n: 3,
    title: "Configure the OAuth app branding.",
    body: (
      <>
        Go to <strong>Google Auth platform &rarr; Branding</strong>. If you
        cannot find it, use the direct link to the right. If Google shows a
        &ldquo;Get Started&rdquo; wizard (this happens when you&apos;ve never
        configured Google Auth Platform on this project), click{" "}
        <strong>Get Started</strong> and follow the prompts. Fill in App name
        (anything recognizable), User support email (your email), Developer
        contact email (your email). Click through the remaining steps &mdash; no
        changes needed for Scopes. Click <strong>Create</strong>.
      </>
    ),
    link: { href: "https://console.cloud.google.com/auth/branding", label: "Open Branding page" },
  },
  {
    n: 4,
    title: "Add yourself as a Test user.",
    body: (
      <>
        Go to{" "}
        <strong>
          Google Auth platform &rarr; Audience &rarr; Test users &rarr; Add
          users
        </strong>
        . Enter the same email you put in the form. Click <strong>Save</strong>.
      </>
    ),
    link: { href: "https://console.cloud.google.com/auth/audience", label: "Open Audience page" },
  },
  {
    n: 5,
    title: "Create a Desktop OAuth client.",
    body: (
      <>
        Go to{" "}
        <strong>Google Auth platform &rarr; Clients &rarr; Create Client</strong>
        . Application type: <strong>Desktop app</strong>. Name: anything. Click{" "}
        <strong>Create</strong>.
      </>
    ),
    link: { href: "https://console.cloud.google.com/auth/clients", label: "Open Clients page" },
  },
  {
    n: 6,
    title: "Download the JSON.",
    body: (
      <>
        A dialog appears with your client ID. Click{" "}
        <strong>Download JSON</strong> (or the download icon next to the
        credential in the list). The file is named like{" "}
        <span className="font-mono text-xs">client_secret_XXXX.json</span>.
      </>
    ),
    link: null,
  },
  {
    n: 7,
    title: "Paste it into the form.",
    body: (
      <>
        Open the downloaded file in any text editor &rarr; select all &rarr; copy
        &rarr; paste into the <strong>OAuth client JSON</strong> textarea in this
        page&apos;s dialog. It should start with{" "}
        <span className="font-mono text-xs">{`{"installed": {`}</span>. Click{" "}
        <strong>Set up</strong>.
      </>
    ),
    link: null,
  },
  {
    n: 8,
    title: "Authorize in your browser.",
    body: (
      <>
        A Google sign-in link appears. Open it, choose your Google account, click{" "}
        <strong>Continue</strong> past the &ldquo;Google hasn&apos;t verified
        this app&rdquo; warning (this is expected because it&apos;s your own
        private app), and grant the permissions.
      </>
    ),
    link: null,
  },
  {
    n: 9,
    title: "Copy the redirect URL back.",
    body: (
      <>
        After consent, your browser will redirect to a local address &mdash; it
        may say &ldquo;This site can&apos;t be reached&rdquo; or show a blank
        page depending on your OS. Copy the{" "}
        <strong>entire URL from your browser&apos;s address bar</strong> (it
        starts with{" "}
        <span className="break-all font-mono text-xs">
          http://127.0.0.1:…/?state=…&amp;code=…
        </span>
        ) and paste it into <strong>Redirect URL</strong> in the dialog. Click{" "}
        <strong>Complete authorization</strong>.
      </>
    ),
    link: null,
  },
] as const;

export function GogSetupGuide() {
  return (
    <Card>
      <details>
        <summary className="cursor-pointer list-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background">
          <CardHeader className="select-none">
            <div className="flex items-center justify-between gap-4">
              <div>
                <CardTitle className="text-xl">
                  How to get your Google credentials
                </CardTitle>
                <CardDescription className="mt-1">
                  A one-time setup in Google Cloud Console. Takes about 10
                  minutes. &mdash;{" "}
                  <span className="text-blue-600 dark:text-blue-400">
                    Show setup guide
                  </span>
                </CardDescription>
              </div>
            </div>
          </CardHeader>
        </summary>

        <CardContent className="space-y-6">
          {/* Before you start */}
          <div className="space-y-2">
            <p className="text-sm font-medium text-foreground">Before you start</p>
            <ul className="space-y-1 text-sm leading-6 text-muted-foreground">
              <li>You&apos;ll need a Google account you own.</li>
              <li>
                Have the email you typed into the form ready &mdash; it must
                match the Google account you&apos;ll authorize.
              </li>
              <li>
                Open{" "}
                <a
                  href="https://console.cloud.google.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 underline dark:text-blue-400"
                >
                  Google Cloud Console
                </a>{" "}
                in a new tab.
              </li>
            </ul>
          </div>

          {/* Project selection note */}
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm leading-6 text-blue-900 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200">
            Before using the links below, make sure the{" "}
            <strong>correct project is selected</strong> in the Google Cloud
            Console project dropdown.
          </div>

          {/* Steps */}
          <ol className="space-y-4">
            {STEPS.map((step) => (
              <li
                key={step.n}
                className="flex gap-4 rounded-lg border border-border p-4"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
                  {step.n}
                </span>
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="text-sm font-medium text-foreground">
                    {step.title}
                  </p>
                  <p className="text-sm leading-6 text-muted-foreground">
                    {step.body}
                  </p>
                  {step.link && (
                    <a
                      href={step.link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      <ExternalLink className="h-3 w-3" />
                      {step.link.label}
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ol>

          {/* Warning */}
          <div className="rounded-3xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            Heads up: while your OAuth app is in <strong>Testing mode</strong>,
            Google expires the connection every 7 days, so you may need to redo
            step 8 once a week. This is a Google policy for unverified apps.
          </div>

          {/* Troubleshooting */}
          <div className="space-y-2">
            <p className="text-sm font-medium text-foreground">Troubleshooting</p>
            <ul className="space-y-2 text-sm leading-6 text-muted-foreground">
              <li>
                <span className="font-mono text-xs">
                  Access blocked: …app has not completed the Google verification
                  process
                </span>{" "}
                &rarr; re-check step 4; the email under Test users must match the
                email you put in the form.
              </li>
              <li>
                <span className="font-mono text-xs">redirect_uri_mismatch</span>{" "}
                &rarr; you created a Web application instead of a Desktop one. Go
                back to step 5.
              </li>
              <li>
                <span className="font-mono text-xs">
                  This app isn&apos;t verified
                </span>{" "}
                &rarr; expected for your private app. Click Advanced &rarr; Go to
                [app name] (unsafe). It&apos;s safe because it&apos;s your own
                app.
              </li>
            </ul>
          </div>
        </CardContent>
      </details>
    </Card>
  );
}
