// The threads of one project, the Booking app: every strand of the harp is one of these (harp.js), and each opens in the window
// under it (app.js). A line is: title | the AI that runs it | what it last said. They are one mind, so they agree: version 4.2,
// offline mode, Thursday at 9:00, $12 a month. Change one of those here and change it everywhere it is said.
// The AI: c Claude, o ChatGPT, g Gemini, m Muse, n OpenCode, p Pi.
const THREADS=`
Offline mode|c|It is in. A booking saves without a connection and syncs when it is back.
Sync conflicts|c|Two people take the last table: the first keeps it, the second is told at once.
Crash on older phones|o|Found it, in how a date was read. Fixed, and tried on six phones.
Slow search|c|Searching a year of bookings now takes a tenth of a second.
Calendar export|n|Works with Google, Apple and Outlook.
Apple Pay|c|Built. Another AI is reading the payment code before it goes in.
Card retries|c|A card that fails is tried again after 3 days, then after 7.
Quiet hours|o|No alerts after ten at night, unless the booking is for tomorrow.
Passkey sign-in|c|Done. Passwords still work for anyone who prefers them.
Dark mode|g|Every screen checked. Two greys were too close, and are fixed.
Large text|o|31 of 34 places hold at the largest size. The map is left.
Database move|c|Rehearsed twice on a copy. Planned for Sunday at 4:00.
Website widget|n|A restaurant can paste one line and take bookings.
Table planner|m|You can drag two tables together, and the count follows.
Waiting list|c|A cancelled table goes to the first in line within a minute.
Photo loading|p|Photos now arrive small first, then sharp.
Test run 4.2|o|All tests pass. Two that failed by chance were rewritten.
Checkout walkthrough|o|Paid as a customer would, on a phone and a laptop. It works.
Second opinion|g|Read the whole of 4.2. One question, answered by Sync conflicts.
Beta build|p|With 40 testers since Monday. Three reports, all fixed.
iPhone build|c|Signed, and waiting for 4.2 to be released.
Android build|c|Signed, and waiting for 4.2 to be released.
Release 4.2|c|Everything is in. Ship it on Thursday at 9:00?
Rollback plan|c|If 4.2 misbehaves, the last version is back in four minutes.
Uptime alerts|n|Watching. Thursday morning is marked as a release.
Release notes|g|Written from what was merged: offline mode first, then the fixes.
Help center|g|Nine pages now cover offline mode. Two old pictures replaced.
Support replies|m|Told 23 people who asked for offline mode that it arrives Thursday.
Refund rules|c|Rewritten in plain words. Legal wording kept underneath.
Bug inbox|o|Six reports today. Four were one bug, and it is fixed in 4.2.
Common questions|g|“Does it work on a plane?” From Thursday, yes.
Setup guide|m|Cut from twelve steps to five.
Video captions|g|In English, Spanish and German.
Restaurant training|m|A ten-minute lesson for new staff, with a quiz.
App Store page|g|New pictures are in, and appear on Thursday with 4.2.
Google Play page|g|The same pictures, cut to its sizes.
App icon|m|Three to choose from. The second reads best when it is small.
Launch email|m|Ready for 8,200 people. Goes at 9:05 on Thursday, once 4.2 is live.
Launch post|m|“Bookings that work on a plane.” Waits for your yes.
Launch film|g|40 seconds, no voice. Opens in a tunnel, with no signal.
Press note|c|One page, with two pictures. Held until Thursday.
Home page|c|The first line now says offline. Goes live with 4.2.
Pricing page|c|$12 a month, on the page and in both stores.
Search words|g|“Offline booking app” has room. The new page is written for it.
Newsletter|m|May’s letter leads with offline mode, and links to the film.
Partner emails|m|Eleven drafts, each naming the partner’s own city.
Social pictures|g|Six sizes, from the same phone picture as the store.
Ads|g|Paused until Thursday, so nobody sees the old screens.
Brand guide|m|Added: say “without a connection”, never “offline-first”.
Translations|g|Spanish and German are done. French is being read by a person.
Podcast notes|m|Five points for Friday, and one honest answer about price.
Customer stories|c|Two people said yes to being named. Drafts are with them.
Spring pricing|c|$12 a month keeps the most people. The working is in the sheet.
Yearly plan|c|$120 a year, two months free. The page says the same.
Pricing survey|o|212 answers. Most would pay more for offline mode.
May forecast|c|Redone with the $12 price. Cash lasts four months longer.
April books|c|Closed. Two receipts still need you.
Invoices|o|Three are late. Polite reminders are drafted.
Sales tax|c|Registered in two more states. Filings are in the calendar.
Server costs|n|Down by a fifth since Photo loading was finished.
Payroll dates|o|Paid on the 28th, because the 30th is a Saturday.
Investor update|c|Four slides, with the $12 price and Thursday’s release.
Board deck|g|Slide 6 follows the May forecast. It changed this morning.
Grant form|c|Two of nine questions need your own words.
Subscriptions we pay for|n|Found three nobody uses. Cancel them?
Terms of use|c|Offline copies are covered now. The change is marked.
Privacy page|c|Says what is kept on the phone, and for how long.
Restaurant contract|c|Their lawyer changed clause 4. Here is what that means.
Trademark|o|Nothing close in the US or the EU. The search is attached.
Cookie check|n|None set before you agree. Checked on every page.
Data requests|c|One person asked for their data. The file is ready to send.
Accessibility report|o|Written for the contract with the city.
Home screen|m|Tonight’s table comes first. Tried on five people.
Empty screens|m|Each one now says what to do next.
Booking flow|c|Four taps, down from seven.
Icons|m|Redrawn on one grid, 48 of them.
Colors for the map|g|Readable by people who do not see red and green apart.
Design review|g|Offline screens match the rest. One button moved.
Sound|m|A small one when a table is confirmed. Off by default.
Onboarding|m|Asks for one thing at a time now.
Print menu|g|A page a restaurant can print, with its booking code.
User interviews|c|Nine so far. The word they all use is “tunnel”.
Why people leave|o|The top reason was losing a booking with no signal.
Rivals|g|Two of five work offline. Neither can change a booking.
Usage report|o|Friday at seven is the busiest hour of the week.
Feature requests|c|Sorted into nine groups. Offline was first for a year.
City list|g|Lisbon and Austin next, by how many already ask.
Restaurant interviews|c|They want fewer phone calls. Waiting list answers that.
Survey for May|o|Six questions. Sent two weeks after 4.2, not before.
Prices elsewhere|g|Between $9 and $19 a month. $12 sits where you want it.
Lisbon launch|m|Forty restaurants to write to, in Portuguese.
Austin launch|m|Waits for Lisbon. The plan is the same, one month later.
Restaurant sign-ups|c|Seven this week. Each has had a welcome and a guide.
Hotel partnership|c|They want offline mode before they sign. Told them Thursday.
Festival week|g|Extra servers are booked for the 12th to the 19th.
Hiring a designer|c|Eleven applied. Four are worth your hour.
Contractor hours|o|April is added up and matches the invoices.
Team handbook|m|New page: how a release works, taken from this one.
Meeting notes|g|Tuesday’s decisions are in the Wiki. There were three.
Office move|o|The internet is booked for the day before.
Password clean-up|n|Two shared logins replaced with one for each person.
Backups|n|Restored one to be sure. It took nine minutes.
Security check|o|Read all of 4.2. Nothing to fix before Thursday.
After the release|c|From 9:00 on Thursday, watches for bugs and writes the fixes.
`.trim().split('\n').map(l=>{const [name,ai,said]=l.split('|');return {name,ai,said}});
