# SEO client dashboard

A read-only SEO report with vanilla HTML, CSS and JavaScript, native SVG charts and a signed JSON snapshot. The application has zero npm dependencies. Node.js 24 LTS serves four allowlisted routes over HTTPS. The source repository and CI artifact contain application code only. Each client has a separate deployment, access list, signing key and snapshot.

## Verify

Run `npm test`. The tests cover data validation, authentication, route isolation, TLS, snapshot approval, stale updates, and the frontend payload budget. GitHub Actions builds a source-only deployment archive from the development branch.

## Deploy on GitHub

Authenticated GitHub hosting requires a private GitHub Pages site in a GitHub Enterprise Cloud organization. The site can use its GitHub-provided HTTPS URL. Repository readers can view it after signing into GitHub.

1. Install the reviewed branch in the eligible private organization repository and enable GitHub Actions as the Pages source. Set Pages visibility to **Private**, keep the default Pages URL, and require HTTPS. Restrict the `dashboard-snapshot` and `github-pages` environments to the reviewed production branch.
2. In the `dashboard-snapshot` environment, set variables `PROJECT_ID` and `REVIEWER_PUBLIC_KEY`. Follow the review and signing steps below, keeping the approved signed envelope as the reference for the next update. Upload the current signed envelope as the environment secret `SIGNED_SNAPSHOT`. Authorized team members should approve and update that environment in sequence.
3. Run **Publish verified private dashboard**. The workflow checks repository and Pages visibility before packaging and again before deploying. Confirm the page and JSON are blocked in a signed-out browser and readable with an authorized account. Grant clients read-only repository access after identifying the approved GitHub accounts. Keep private evidence and credentials outside the client repository.

The personal source repository can run tests and produce the code archive. GitHub Pages on a personal repository does not provide authenticated site access.

## Run the authenticated Node server


1. Extract the GitHub Actions archive into `/opt/seo-dashboard` on a Linux host with Node.js 24 LTS and a dedicated `seo-dashboard` service account. Point the client dashboard DNS name to the host and provision a trusted TLS certificate for that name. Limit inbound traffic to the dashboard HTTPS port and the host’s approved management channel.
2. Install `deploy/dashboard.env.example` as `/etc/seo-dashboard/dashboard.env` and set the project ID and paths. Install the TLS full chain and key with service-readable permissions. Restart the service after certificate renewal.
3. Create a private JSON account file mapping viewer usernames to hashes. Run `node scripts/account.mjs VIEWER` in a secure operator shell to generate each random credential and hash. Store the generated password in a password manager, share it through the approved private channel, and put only the hash into the account file. Restart the service after removing or rotating an account.
4. Generate an Ed25519 approval key pair on the reviewer’s system. Keep the private key there and install only the public key on the dashboard host. Follow the refresh workflow below to approve and install the first snapshot. The service must be able to read the signed snapshot and must have no write permission to it.
5. Install the systemd unit in `/etc/systemd/system/` and run `systemctl daemon-reload` and `systemctl enable --now seo-dashboard`. The unit assumes Node is at `/usr/bin/node`. Test anonymous and incorrect credentials against both the HTML and JSON routes. Confirm 401, then confirm 200 and the expected verification date with an authorized viewer and a trusted certificate. Verify that write requests return 405. Never put passwords into URL query strings.

## Daily checklist refresh

Keep the existing SEO checklist and proof-of-work register as the source of verified changes. The dashboard reads one sanitized JSON snapshot. Update snapshot counts and metrics from documented evidence and use the source verification date. A checklist change needs a stable task ID or an explicit section count, with enough context to avoid counting a completed task twice. The expander will display unavailable row states when the source gives only section totals.

For a private offline preview, run `node scripts/offline-preview.mjs CANDIDATE PREVIEW.html`. Replace the existing private preview and snapshot under the same file identities. Previously downloaded copies remain dated snapshots.

Once private Pages is configured, the publish workflow can run after a reviewed, signed snapshot replaces the protected environment secret. Trigger it manually or emit a `repository_dispatch` event of type `verified-snapshot-updated` from the authorized private publisher. The event contains no report data or signing credentials. GitHub loads workflows for this event from the repository’s default branch.

## Refresh verified data

The existing SEO record is the authority. The reviewer prepares a client-facing snapshot from evidence already recorded there. Use actual report windows and put the reporting cutoff and scope in the data. The reviewer must check that each figure, issue, milestone or status is appropriate for the client. A status of `verified` counts toward completion only after the individual task is documented. The signed envelope contains only the public-facing snapshot and hashes. Keep the register, source evidence, review excerpts, candidate snapshot and credentials out of Git.

1. Use the latest local Markdown export of the register and the sanitized candidate JSON. Run `node scripts/sync.mjs review CANDIDATE REGISTER [CURRENT PUBLIC_KEY]` and save standard output in a private review file. Include both optional arguments after the initial publication. For each requested review key, enter a verbatim excerpt from the register. Each newly verified or renamed verified task requires its own citation. An original checklist export that supplies section counts without row states can use a section-level verified count and the `unconfirmed` row status. A section-level change requires an excerpt from the register documenting that count. Confirm the actual match between the excerpt and the task or field before setting `approved` to `true`. The CLI verifies exact text presence, schema, snapshot digest and register digest. The human reviewer verifies meaning.
2. Run `node scripts/sync.mjs approve CANDIDATE REGISTER REVIEW PRIVATE_KEY SIGNED [CURRENT PUBLIC_KEY]`. Keep the register, reviewer key and excerpts on the reviewer’s system.
3. For private GitHub Pages, replace the protected environment secret and run the deployment workflow. For the Node server, transfer the signed envelope via the host’s approved admin channel. Run `node scripts/sync.mjs publish SIGNED LIVE_PATH PUBLIC_KEY PROJECT_ID` with permission to write the destination directory. This verifies the signature and project, rejects stale revisions, locks concurrent publishers and uses atomic replacement. The application reads the current authorized snapshot on its next JSON request.
4. Verify date, counts, representative metrics and issues via the authenticated URL. To correct a published revision, approve a replacement against the current envelope and date the new verification accurately.

For a site without a trustworthy exact verification time, use a verification date with `precision: "day"`. For time-based snapshots use `precision: "second"` and an ISO 8601 timestamp with a UTC offset. A report’s previous period should be the same length and use the same reporting scope and metric definitions. Keep it null until comparable evidence exists.

Use `test/fixture.json` as a structural example for a new client and keep client files outside source control. Local development uses the same authenticated routes on loopback HTTP with `DASHBOARD_DEV=1` and an unsigned candidate. Production always requires HTTPS and a valid signed envelope.

## Private managed hosting

The source repository includes a dependency-free Worker build for private managed hosting. The hosting checkout uses a private Site identity and a D1 binding named `DB`. With the host manifest installed, run `node scripts/build-sites.mjs` to package the same frontend and schema used by the dashboard elsewhere. Bootstrap and daily refreshes update the stored snapshot through the authenticated publisher endpoint. The update requires an ETag precondition and a publisher key, so viewer access grants no write permission. Keep the credential and the Site staging checkout outside the GitHub repository.
