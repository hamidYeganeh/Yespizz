# Connected staging

## Pilot shift guide

**Before opening.** In the restaurant console, confirm today's hours and closures, delivery area, minimum, fee, and item availability. Keep order intake paused until the shift lead confirms that checkout, the restaurant queue and courier dispatch are reachable. In dispatch, create a shift code for the assigned courier and let that courier activate it on their device. Keep passwords and shift codes out of the shared results.

**During the shift.** The restaurant opens **Active orders**, accepts paid orders before their acceptance deadline, and updates preparation and pickup readiness. Dispatch opens **Ready for pickup**, finds orders marked **No courier assigned**, and assigns a courier. The courier checks the reference, destination and delivery notes, confirms pickup, and confirms delivery after handoff. The admin uses the order reference to open the timeline, receipt status and support ticket.

**When an order needs attention.** For an unconfirmed payment after returning from Stripe, have the customer use **Check payment status** on the same order before retrying payment. For a paid order without acceptance, contact the restaurant and check the timeline. If no courier is available, tell the shift lead, review the promised time and contact the customer through order support. For a failed or pending refund, compare the recorded amount and payment with Stripe Test before attempting another action.

**Closing the shift.** Pause incoming orders and work through open orders and support tickets. Pausing excludes the restaurant from new checkout quotes. Paid orders already offered to the restaurant can still be accepted or declined. An open Stripe session can still complete, so keep an operator on the order queue until outstanding sessions settle. Couriers select **End shift** and verify that their deliveries and sharing controls are cleared. Record the deployed commit, app build, order references, unresolved cases and timestamps in the pilot record. The shift lead checks alerts and hands over unresolved orders before the next shift.

For local HTTP regression testing, run the demo launcher with fresh databases, then run `node scripts/verify-demo-http.mjs <path-to-demo.json>` using the credentials file it prints. The runner requires loopback origins and demo payment mode.

The CI command `node scripts/demo.mjs --verify --verify-built --verify-restore` also backs up the completed test run, restores it into a separate directory and checks the relationship between the customer account, paid order and resolved support ticket in the restored databases.

For manual browser review after building all five services and writing the release commit to `.release-id`, run `node scripts/demo.mjs --serve-built`. This uses temporary SQLite databases, simulated payment and loopback listeners. Use the generated credentials file for the four roles and stop the launcher when the review is finished.

Run the four Next.js apps and NestJS on the same persistent host. Use separate Vercel front-door projects for staging so existing domains can keep serving their current deployments. Each staging project needs a catch-all external rewrite from `/:path*` to the corresponding host HTTPS origin followed by `/:path*`. Route customer, admin, restaurant and courier traffic to ports 7031, 7032, 7033 and 7034 through the host reverse proxy. Keep NestJS on loopback port 7038. Disable proxy buffering on the restaurant order stream.

Generate each front-door project's `vercel.json` with `node scripts/vercel-front-door.mjs <workspace> <host-https-origin> <public-vercel-https-origin>`. The generator prints the configuration and does not deploy it. Use the matching upstream for each workspace. The upstream hostname must differ from the public Vercel hostname to avoid redirecting proxy traffic back to the front door.

If the persistent host uses Caddy, adapt `deploy/Caddyfile.example`. Replace each site hostname with its origin DNS record and each imported hostname with the corresponding public Vercel domain. The proxy pins the Host and forwarded protocol to those configured values so local same-origin checks see the browser-facing address. Validate the Caddyfile on the host, then test cookies, Stripe webhook forwarding and the restaurant event stream through Vercel.

Use Node 24 and build with `npm run build --workspaces --if-present`. Start the web apps with their workspace start scripts and NestJS with `npm run start:prod -w api`. Supervise all five processes and set their production environment before starting them.

On Linux with systemd, build each release under its own directory and point `/opt/yespizz/current` to that release. Put the shared settings from `deploy/staging.env.example` in `/etc/yespizz/staging.env` with restricted permissions. Make the data directory writable by the `yespizz` service account. Install `deploy/yespizz@.service` and start the instances `api`, `application`, `admin`, `business` and `courier`. The launch script binds all web listeners to loopback. Set up host HTTPS routing before wiring the four Vercel projects. To roll back an app-only change, point `current` back to the preceding compatible build, restart the instances and recheck the open orders.

- Set the same absolute `ORDER_DATABASE_PATH` and `BUSINESS_DATABASE_PATH` wherever consumed. Configure persistent `ADMIN_DATABASE_PATH` and `AUTH_DATABASE_PATH` for NestJS.
- Set `ADMIN_EMAIL` to the pilot administrator mailbox before the first boot. Existing installations keep the legacy administrator identity unless this setting is supplied. Changing the address changes which administrator session the API accepts. Rehearse an address change against a restored copy before applying it to an existing installation.
- Set `YESPIZZ_API_URL` to the internal NestJS origin and configure `BETTER_AUTH_URL`, `ADMIN_AUTH_URL` and `BUSINESS_AUTH_URL` with the respective browser-facing Vercel origins. Check POST origin validation on each domain before giving access to testers.
- Leave `COMMERCE_DATABASE_URL` and `COMMERCE_POSTGRES_URL` unset in this topology so public content reads the same SQLite records the panels write. Do not enable local demo checkout or the offline build flag.
- Set Stripe Test credentials and register the customer webhook on the front-door domain. Configure test email delivery and any approved map or push integrations. Give the staging database its own storage directory.

Run `node --env-file=/etc/yespizz/staging.env scripts/check-staging.mjs` before starting staging. The check reports variable names and configuration problems without printing values. The systemd unit repeats the check as the service account. Create the writable data directory before starting any instance. For initial host and domain setup, both Stripe settings and both email settings may be left empty. Checkout stays unavailable until Stripe Test is configured, and pilot acceptance still requires Stripe and email verification. The check rejects partial provider configuration and Stripe Live keys.

Before inviting testers, repeat the check with `--pilot` to require both Stripe Test settings and both email settings. The command checks configuration locally. Verify payment and email delivery with the actual test providers before accepting the pilot.

For a coordinated restore rehearsal, pause writes across all five services and run `node scripts/backup-sqlite.mjs /secure/backups/pilot-YYYY-MM-DD` with the four absolute database paths set. The destination must be a new directory. Only use snapshots containing `complete.json`, which is created after all copies pass SQLite's integrity check. Keep the parent directory restricted to the backup operator. Run `node scripts/restore-sqlite.mjs /secure/backups/pilot-YYYY-MM-DD /secure/rehearsal/pilot-YYYY-MM-DD`. Use a new directory. Start isolated processes with the four paths printed after verification succeeds. Discard the restore directory if the command fails. Verify a known account, order and support record, then compare their references and states. Keep the original files available for rollback.

Before inviting testers, confirm that checkout can return to the public domain from Stripe and that the order stream reconnects or continues through polling. Build the connected Android packages using the commands in [the native guide](apps/application/NATIVE.md). Record the deployed commit, package version, test order reference and results for each role in the pilot checklist.

Run `node --env-file=/etc/yespizz/staging.env scripts/smoke-staging.mjs` from outside the persistent host to verify the four HTTPS entry points, order storage, payment configuration, shared menu and courier session requirement. The read-only probe also checks that checkout is accepting orders with demo payment disabled. The pilot purchase still verifies an actual Stripe Test transaction, sessions, fulfillment and the native apps.

Run `node scripts/monitor-orders.mjs` periodically with `ORDER_DATABASE_PATH` set on the persistent host. Wire exit code 1 to the on-call order alert and exit code 2 to a monitoring failure alert. Exit code 0 means the query succeeded and found no flagged orders. Output contains only counts grouped by order and payment status. The operator can inspect individual orders in the admin attention queue.

Route the `stripe_webhook_processing_failed` event from the customer service journal to the shift alert receiver. The event records the HTTP status without the request payload or signature. Configure the provider-side webhook delivery alert as well so failures at the proxy or host are visible. In Stripe Test, check that a failed delivery is visible to the shift operator, restore the failing dependency, and retry the delivery from Stripe before reconciling the matching order in admin.

If Stripe Connect is enabled, route `restaurant_settlement_failed` events from the courier and staff service journals to the same receiver. Use the order reference to reconcile the transfer in Stripe and the order in admin. The delivery remains open until settlement succeeds. After restoring the dependency, repeat the delivery confirmation on the assigned courier's device. The transfer uses the same idempotency key on retry.

For a pilot report, run `node scripts/pilot-order-report.mjs <start-ISO> <end-ISO>` against the dedicated pilot database. It reports orders created within the interval and their outcomes as of query time. Payment completion uses orders with a recorded payment session, a prior expired session, or confirmation as its denominator. Average acceptance time starts at payment confirmation and reports the number of orders with a valid timing sample. Set `PILOT_EXCLUDE_ORDER_REFERENCES` to the comma-separated order references from internal rehearsals on staging. Use separate pilot storage to keep local demo orders out of the report.

The delivery measure compares completed deliveries with the initial target saved in the order. Scheduled orders use the booked time. Immediate orders use payment confirmation time plus the original estimated minutes. Later courier estimates do not change this baseline. Deliveries missing a usable target or completion event are excluded from the rate and remain visible in the total delivered count.

The pilot report also sums EUR order totals for delivered orders that still show as paid. The net amount before VAT is available when every included order has a recorded tax value. Reconcile these orders with Stripe and the branch invoices before calculating contribution. Use measured platform or restaurant revenue according to the operator's business model and deduct the actual variable costs for the same period, including unrecovered costs on cancelled or refunded orders. Retain the source references for Stripe fees, courier costs, ingredients and packaging.

Run the same smoke command with `--sessions` and supply `PILOT_CUSTOMER_EMAIL`, `PILOT_CUSTOMER_PASSWORD`, `PILOT_ADMIN_EMAIL`, `PILOT_ADMIN_PASSWORD`, `PILOT_RESTAURANT_EMAIL` and `PILOT_RESTAURANT_PASSWORD` in the runner environment. Use dedicated staging accounts. The command signs in through each public domain and checks the returned cookie and account identity. Keep these credentials separate from the shared service configuration.

Before provider credentials are installed, run the smoke command with `--setup` and `PILOT_EXPECTED_RELEASE` set to the deployed SHA. This verifies that the four public routes reach the expected release and that both Stripe and demo checkout are disabled. Run the normal smoke command after configuring Stripe Test to verify paid checkout readiness.

For an assigned, paid pilot order, add `--order` to the smoke command. Supply `PILOT_ORDER_REFERENCE`, `PILOT_ORDER_TOTAL_CENTS`, `PILOT_ORDER_STAGE` and the active test rider's `PILOT_COURIER_SHIFT_TOKEN` as runner secrets. Use `ready` or `out_for_delivery` to compare the order across all four interfaces. Re-run at `delivered` to check the three interfaces that retain completed orders. Use the Stripe Test amount in cents and keep the rider session token out of shared reports.

Before dispatch, run the same check with `--unassigned` and `PILOT_ORDER_STAGE=ready`. The smoke test checks that admin and restaurant report no assigned courier and uses no shift token for that checkpoint.

After cancelling or declining payment in Checkout, use `--unpaid` with `PILOT_ORDER_STAGE=pending_payment` and the observed `PILOT_ORDER_PAYMENT_STATUS=pending` or `failed`. Supply the same reference and expected total. This checkpoint checks that the order remains visible to customer and admin, that no paid receipt was sent and that the restaurant queue excludes it.
Add `--stripe-payment` to the unpaid checkpoint to confirm that the Checkout Session is unpaid in Stripe Test and matches the expected order, total and return URLs.

For the customization exercise, place two configurations of the same product and add `--configured-order`. The check verifies both lines remain distinct and that the customer, admin and restaurant APIs agree with the receipt on quantities, prices, selected options and recorded base allergens.

Add `--webhook` and supply `STRIPE_WEBHOOK_SECRET` to check that the public proxy preserves the POST body and Stripe signature header. It sends a probe with an event type that cannot update orders. Verify actual sender delivery and checkout events separately in Stripe Test.

Add `--stream` to the session smoke command to check that the authenticated restaurant stream delivers a snapshot and heartbeat within fifteen seconds through the public proxy. The command disconnects, fetches the polling endpoint, then opens a new stream and requires a fresh snapshot and heartbeat. During the pilot, also interrupt the browser stream and verify that the restaurant UI refreshes by polling and reconciles after reconnection.

Add `--delivery` with `PILOT_DELIVERY_POSTCODE`, `PILOT_OUTSIDE_POSTCODE`, `PILOT_DELIVERY_MINIMUM_CENTS` and `PILOT_DELIVERY_FEE_CENTS` from the approved branch setup. Run during the test shift to verify that the public customer domain returns the approved amounts and the earliest available delivery, and that the outside postcode is unavailable.

For the intake pause rehearsal, first pass `--delivery`, then pause all branches from the admin panel. Run the smoke check with `--intake-paused` and the same `PILOT_DELIVERY_POSTCODE` while Stripe Test stays configured. It checks that all public branch listings show intake paused and that the previously available postcode is unavailable. Restore the intended branch settings and repeat `--delivery`.

For connected Android pilot APKs, run the Build and test workflow manually with the customer and courier staging HTTPS origins. Download the two pilot APK artifacts from that workflow run. Each artifact name includes its app, run ID and attempt. Install them on test devices and record the workflow run alongside the order reference.

Enable the optional signed customer bundle when the Android upload key is available. Set repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. The workflow verifies the AAB signature and saves the signed artifact without submitting it to Google Play.

For an order owned by the pilot restaurant that was cancelled or rejected after payment, use the corresponding stage and set `PILOT_ORDER_PAYMENT_STATUS` to `refund_pending` or `refunded` to match the checkpoint. Compare the original order total with the receipt and verify the refund amount separately in Stripe Test.

At a paid checkpoint, add `--stripe-payment` with `PILOT_STRIPE_CHECKOUT_SESSION_ID` and a restricted Stripe Test key with Checkout Session read permission as `PILOT_STRIPE_READ_KEY`. The smoke check compares the Stripe checkout with the order reference, payment status, currency, amount and both customer return URLs. Use a Checkout Session created by the release under test. On the actual APK, also follow both return paths and verify that the expected screen opens with the correct order.

At a refunded checkpoint, use `--stripe-refund` with `PILOT_STRIPE_REFUND_ID`, `PILOT_STRIPE_CHECKOUT_SESSION_ID`, and a restricted Stripe Test key that can read both resources as `PILOT_STRIPE_READ_KEY`. The check verifies the order reference, success status, currency, full amount, and that the refund belongs to the original Checkout Session's PaymentIntent.

Install `deploy/yespizz-order-monitor.service` and `deploy/yespizz-order-monitor.timer` in the systemd unit directory. Run `systemctl daemon-reload` and `systemctl enable --now yespizz-order-monitor.timer`. Set `ORDER_ALERT_WEBHOOK` for order alerts. Forward service failures to the pilot on-call alert channel and verify receipt during the shift rehearsal. The unit logs grouped counts to the journal. Exit 1 means orders need attention and systemd records the run as successful. Exit 2 marks the service failed because the database query or alert delivery could not be confirmed.

Set `ORDER_ALERT_WEBHOOK` in the service environment to an HTTPS receiver that accepts the monitor JSON payload and returns a 2xx response. The monitor retries failed notifications, suppresses repeated identical reports, and sends one `ok` report when a previously reported incident clears. Verify both alert and recovery delivery to the actual shift channel before accepting testers.

While the pilot order is out for delivery, share location from the assigned device and add `--courier-location` to the order smoke check. It requires a location update within the last two minutes and compares its timestamp and routing status in the customer and courier responses.

To validate all four Vercel mappings together, use `node scripts/vercel-front-door.mjs --all mapping.json`. Provide four JSON keys, `application`, `admin`, `business` and `courier`, each with `host` and `public` HTTPS origins. The output maps each role to its Vercel configuration. Save each config in its corresponding front-door project.

Use `node scripts/vercel-front-door.mjs --caddy mapping.json <release-sha>` with that same mapping to generate the host Caddy configuration. Use the full deployed commit SHA. Validate the output on the staging host before reloading Caddy.

Regenerate and reload the Caddy configuration after switching releases. Set `PILOT_EXPECTED_RELEASE` to the same SHA when running the public smoke check to verify that all four domains reach the proxy configured for the intended release. Repeat with the prior SHA during rollback rehearsal.

During each host build, write the checked-out commit SHA followed by a newline to `.release-id` at the root of that release directory. The launcher reads it on process start. With `PILOT_EXPECTED_RELEASE` set, the smoke check requires the customer health response to report that SHA in its JSON as well as in the proxy header.

From a fresh checkout in a new release directory, run `sh deploy/prepare-release.sh`. It builds the connected web services and API and writes `.release-id` only after a successful build of the clean checkout. Switch the host's current release pointer only after this step passes.

Use `sh deploy/select-release.sh /opt/yespizz/current <absolute-release-directory>` to validate the marker and all five build outputs and replace the pointer atomically on Linux. Record the previous directory the script prints. To roll back, select that directory with the same command, restart the five instances and verify `PILOT_EXPECTED_RELEASE` and open orders through the public domains.

After switching, restart `yespizz@api.service` first and run `node /opt/yespizz/current/scripts/check-host-release.mjs --api-only`. Once the API reports the new release, restart the four frontend instances and run the same command without `--api-only`. It waits for the five loopback services to report the selected release. Then run the public smoke check with the same SHA.

CI runs `node scripts/demo.mjs --verify --verify-built` after the staging build. This runs the production build output with fresh loopback-only demo databases and simulated payments. The staging preflight rejects the built-verification flag.

The manual workflow uploads separate customer and courier APK artifacts. Each artifact name includes the source commit and run attempt, and each archive contains the signed APK and its `SHA256SUMS` file. After extraction, run `sha256sum -c SHA256SUMS` from the directory containing the APK to confirm the file matches the build output.

For a signed customer AAB, supply `android_version_code` and `android_version_name` in the manual workflow. Choose a version code higher than the last one uploaded. Set `ios_build_number` to the intended device build number. CI compares it with the number embedded in the unsigned iOS app. Apple signing and TestFlight upload are performed separately.

On a Mac with Xcode, the distribution certificate and its provisioning profile, set `CAPACITOR_SERVER_URL` to the customer staging origin and `YESPIZZ_IOS_TEAM_ID` to the Apple Developer team ID. Run `sh deploy/archive-ios.sh <new-absolute-output-directory> <ExportOptions.plist> <build-number>` using that team's App Store Connect export options. The script archives the app and checks the exported IPA's signature, build number, push and debugging entitlements, and embedded HTTPS origin. Run `shasum -a 256 -c SHA256SUMS` from the export directory before uploading the staging build to TestFlight. Verify the installed TestFlight build on an iPhone before accepting the iOS pilot. Obtain the owner's approval before public store submission.

## Pilot acceptance record

Record the deployed commit, the four public HTTPS origins, the CI run, the APK SHA-256 checksums, the signed AAB version code and the TestFlight build number. For each scenario, record the date and time, the device and app build, the tester role, and the outcome and evidence link. Keep credentials, payment details and customer addresses out of the record.

For the shared order, record the order reference, EUR amount in cents, Stripe Test Checkout Session ID and PaymentIntent, and timestamps for payment confirmation, restaurant acceptance, pickup and delivery. Record which checkpoint was observed in customer tracking and receipt, restaurant, courier and admin. For a refund, also record the Stripe Test refund ID and the time it reached the terminal state. Mark device accessibility and each failure or recovery scenario independently.
