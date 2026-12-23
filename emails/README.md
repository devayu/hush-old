# Email templates

The API sends only a template alias and its variables ([mailer.ts](../apps/api/src/services/mailer.ts)). Resend holds the published HTML; these files are the source.

Create both once, then publish them. Sending fails until they are published.

```sh
npx resend-cli@latest templates create --name hush-code --alias hush-code --html-file emails/hush-code.html \
  --var TITLE:string --var INTRO:string --var CODE:string --var MINUTES:string
npx resend-cli@latest templates create --name hush-notice --alias hush-notice --html-file emails/hush-notice.html \
  --var TITLE:string --var BODY:string
npx resend-cli@latest templates publish hush-code
npx resend-cli@latest templates publish hush-notice
```

After an edit: `templates update <alias> --html-file <file>`, then `templates publish <alias>`.

Both use `apps/web/public/email/banner-v1.png`, served by the dashboard. Mail apps cache it, so give a changed banner a new file name. Deploy the web app before publishing a template that uses it.
