# Email templates

| Email | Source | Sent by |
| --- | --- | --- |
| Download link | `../src/email.ts` (`HTML`, `TEXT`) | the Worker, on `POST /a/send-link` |
| Launch or release announcement | `announcement.html`, `announcement.txt` | a maintainer, as a Resend Broadcast |

Both use one shell (the same `<head>`, banner, card and footer). Change it in both.

## Send an announcement

1. Copy `announcement.sample.json` and write the values. Keep each to one line.
2. Fill the templates:

   ```
   node --experimental-strip-types templates/fill.ts values.json out/
   ```

3. Create a Broadcast from `out/announcement.html` and `out/announcement.txt`, with
   `HEADLINE` as the subject, and send yourself a test first.

`{{{RESEND_UNSUBSCRIBE_URL}}}` stays in the output: Resend fills it for each recipient, in
Broadcasts only.

Send only to people who asked for release email. Addresses typed into "Email me the link" are
never added to a list (see the privacy policy).

## The banner

The download link email carries the banner inside the message (a CID part), so opening it asks
no server for anything. Resend's Broadcast API has no attachments field, so the announcement
loads `https://pill.dev/assets/email-banner.png`: one static file, the same URL for everyone.
Deploy the site before the first announcement.

Keep open and click tracking off for the domain in Resend.

`banner.svg` is the supplied lockup on the brand's lanes. To rebuild after a change (librsvg
and ImageMagick), then paste the new base64 into `../src/email-banner.ts`:

```
rsvg-convert -w 1120 -h 272 templates/banner.svg -o banner-full.png
convert banner-full.png -strip -dither None -colors 256 -define png:compression-level=9 \
  -define png:exclude-chunk=all PNG8:../../src/landing/static/assets/email-banner.png
base64 -w0 ../../src/landing/static/assets/email-banner.png
(cd ../.. && node ops/build-flagship.mjs)
```
