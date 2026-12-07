# Coach KJ Tennis Pro

Phone-first booking site for Coach KJ, on Firebase Hosting and Firestore. Plain HTML, CSS and JS with no build step.

## Pages
**Test drive:** coachkj.net/test opens every page in practice mode (?demo): sample customers and lessons saved only in that browser, with a Reset button. Nothing touches real data. Anyone can open it from the **Test drive** button on the home page (and its footer) or on the coach sign-in screen.

Works on phones and on computers (on a wide screen the customer pages show KJ's photo beside the booking, and the coach backend gets a sidebar).

- `/` is the public home page. It has a "Text KJ to get your link" button.
- `/c/<token>` is each customer's private booking link. Their rate is built in. The page opens with **Monthly schedule**: the customer sets their usual weekly lessons once (up to 3 day + time pairs, saved as `links/{token}.weekly`), and each month (this month or next) fills in with those dates, marked Booked, KJ isn't free, or to book. **−** skips a week, **+ Add a lesson** opens the picker with the month already filled in, and **Book & pay $X in Venmo** books them all and opens one Venmo payment for the total (package lessons are used instead when they cover it; Other ways to pay offers the bill, cash or check). Booking from the picker works the same way: tap as many times as you like (and "Add every Tuesday at 4 this month"), then review with checkboxes and pay once. Next comes **Your balance** (what's due now: lessons through today, late-cancel fees and lessons they chose to Venmo up front, less account credit; upcoming lessons on the monthly bill are shown as "not counted yet"), a Venmo button for it and package lessons left. Then **Your lessons**: every booked lesson with a big date, time and how it's being paid. Tapping a lesson opens it to move, cancel (per KJ's rules) or add it to the phone calendar. **Book a lesson** picks a time, then the monthly bill, Venmo, cash, check or a package lesson. **See my bill** and **Account history** open on their own screens.
- `/coach` is the coach backend (Google sign-in) with four tabs:
  - **Who paid:** weekly collected and owed totals, packages sold, plus Mark paid, which stamps today's date.
  - **Schedule:** Day or Month view; **Taken ✓** marks a lesson done (time-stamped) and can open a ready-made thank-you text (Settings); cancel with a reason (rain, sick, …; paid lessons can be credited), **Rain out** a whole day, week view, add lessons (any length, any quarter hour, repeat weekly), block times or days, and **Text tomorrow's reminders** (opens Messages with each reminder written).
  - **Bills:** one bill per customer per month: lessons, cancellations with their reason, credits, what's paid and the total due. **Text bill** sends it itemized with a Venmo link for the total; **Mark month paid** clears the month in one tap; **Adjust** adds a credit or extra charge.
  - **Customers:** rates, "Text link", lesson packages that count down, and each customer's full time-stamped history.
  - **Settings:** Venmo handle, location, hours, availability, lesson types, **base rate per hour** (prices follow lesson length), and the **cancellation policy** (e.g. less than 24 hours = 50%, less than 2 hours = full price; checked by the database rules too).
  - **Stats:** for a month or all time — lessons booked, taken and cancelled (count and $), late-cancel fees, average notice, cancellations by reason, notice given, and who cancels most (tap a name for their history). Worked out on the coach's page; nothing new is readable by customers.
- **Cancellations** always keep the lesson, marked cancelled, with reasonCategory (weather/travel/sick/conflict/other), reasonNote, cancelledAt, cancelledBy, noticeHours, feePercent and feeAmount. Weather has its own optional policy (default: always free). Older free-text cancels are sorted into categories when read; old data isn't rewritten.
- **Activity log** (button on Who paid): every booking, move, cancel, payment, package and change, with date, time and who did it. Entries can't be edited or deleted. Each customer sees their own lesson, payment and package-credit lines under **Your account** on their link.

The first Google account to sign in at `/coach` is asked to claim the site. After that, only that account can open the backend. **Sign in yourself right after the first deploy.**

## Put it live (first time)
```
cd ~/coach-kj && chmod +x setup.sh && ./setup.sh
```
This creates the Firebase project `coachkj-tennis` (pass another id if that one is taken), the web app and the database, then deploys. After that:
1. Turn on Google sign-in: Firebase console → Authentication → Sign-in method → Google → Enable.
2. Open `https://<project>.web.app/coach`, sign in, and tap "Yes, I'm the coach".
3. In Settings, add your mobile, court location, hours and teaching hours.
4. In Customers, add each player and their rate, then tap **Text link**.

## Updates after that
```
cd ~/coach-kj && git pull && firebase deploy --only firestore:rules,hosting
```
`public/js/firebase-config.js` is committed with the live project's web config (safe to be public), so a fresh clone deploys correctly.

## CoachKJ.net
1. Firebase console → Hosting → Add custom domain → `coachkj.net` (and `www.coachkj.net`). Add the DNS records it shows at your domain registrar.
2. Then go to Authentication → Settings → Authorized domains → add `coachkj.net`, so coach sign-in works there.

## Notes
- All dates and times are Hawaii time.
- Lessons start on any quarter hour (:00, :15, :30, :45) inside the teaching hours in Settings. Each day's schedule record (`days/{date}`) holds every 15-minute block, so two online bookings can never overlap. You can add a second player to a time yourself from Schedule.
- Venmo can't report payments back to the site, so you tap **Mark paid** when the money shows up (same for cash and check).
- Without a Firebase config, the site runs in demo mode and saves only in that browser.
