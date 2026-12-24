# Security

hush holds other people's secrets, so please tell us about problems privately first.

## Report a problem

Write to **hello@offspace.studio** with "security" in the subject. Do not open a public issue.

Helpful to include:

- what an attacker could do, and what they need for it (an account, a token, a copy of the database)
- the steps or a small script that shows it
- the version: the commit, or `version` from `/healthz` of the API

Leave real secrets out of the report.

Please give us a chance to fix it before you publish. We will tell you when the fix is out, and credit you if you like. There is no paid bounty.

## Testing

Test on your own copy ([setup](CONTRIBUTING.md#setup)) or, on the hosted service, only with your own account. Do not open other people's data, and do not run load or denial-of-service tests against the hosted service.

## Which versions get fixes

Only the newest commit on `main`. The hosted service runs it.

## What counts

Most interesting: opening a value without the right to, getting from one account into another, a token that does more than its limits, signing in without all the steps, values that show up in logs, URLs or on disk, and changing the audit log through the app.

These limits are known and accepted:

- The API can read values while it hands them out. hush is not end-to-end encrypted, so someone in full control of the running server can open secrets.
- Names of projects, environments and keys, email addresses and the log are not encrypted in the database.
- Someone who can change the code of the dashboard can read what its visitors open or type.
- Once an app has a value, anything inside that app can read it.
- The checksum in the install script catches a broken download. It does not protect against someone who controls the site.

[ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the parts work, with the keys in section 4 and sign-in in section 5.
