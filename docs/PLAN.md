# Family Calendar: plan

A private calendar for Nil, Marian and Sabrina. Its one job is to make sure plans and last-minute changes reach Sabrina, and that Nil and Marian can see that she has seen them.

## What it does (as agreed)

- **People:** Nil and Marian are parents with the same rights. Sabrina is the caregiver.
- **Sabrina adds events** for herself or the kids with no approval. Each one pops up for Nil and Marian.
- **Claude** reads typed notes, photos, flyers, PDFs and pictures of school emails, looks things up on the web when needed, and adds or changes events.
  - What Claude adds is a draft. Nil and Marian see it marked as a draft; Sabrina sees it as a normal event and gets an alert, so nothing is missed.
  - Drafts never publish themselves. Both parents get reminders until one of them approves it.
  - Claude never deletes. A cancellation it finds is shown to the parents as "Claude suggests cancelling", for one of them to confirm.
- **Alerts to Sabrina** for anything new or changed. She taps "Got it" and the parents see "Seen" or "Sabrina hasn't seen".
- **Heads-up before each event** for Sabrina, an hour before by default (7 AM for all-day events). It can be changed per event.
- **Tags, color-coded:** Jishu, Bishu, Both kids, Sabrina (personal) and Nil & Marian (date nights). Sabrina can't use the Nil & Marian tag.
- **Repeating events** (daily, weekdays, weekly, every 2 weeks, monthly, yearly), with "this day only" or "every time" when you change or delete one.
- **Photos:** each person's face shows on their events, and a family photo goes across the top. Nil and Marian change them in Settings. Sabrina has a drawn avatar until there's a photo. Photos live in the app's own database, never in the code.
- **Groups:** a Home group to start. More groups can be added later, each private from the others.
- No in-app voice and no email-forwarding address, as agreed.

## Defaults I chose (easy to change)

- Heads-up: 60 minutes, or 7 AM on the day for all-day events.
- Draft reminders to both parents at 9 AM, 1 PM and 6 PM, only while drafts are waiting.
- If Sabrina hasn't seen a change after 30 minutes and the event is within the next 48 hours, Nil and Marian get an alert, so you know to call her.
- Cancelled events stay visible, struck through, for 14 days, then disappear.
- Stay signed in on each phone for a year.
- Claude model: Claude Opus 5.5, with up to 5 web searches per note.

## How it's built

One small AWS setup, in Nil's own account:

| Piece | What it does |
|---|---|
| Lambda function (Node 22) with a Function URL | Serves the app, the API and Claude calls, and runs a 5-minute clock for heads-ups and reminders |
| DynamoDB table | Events, members, who has seen what, phone alert subscriptions |
| Cognito user pool | Sign-in. Only the three of you are invited; nobody can sign themselves up |
| Parameter Store (SecureString) | Holds the Claude API key. Nil puts it there himself; it is never in the code |
| Web Push | Alerts on Android (Chrome) and on iPhone (once the app is added to the Home Screen) |

The app is a PWA: open the link, add it to the Home Screen, and it behaves like an app on all three phones.

## Monthly cost (estimate)

- **AWS:** about $0 to $1. Lambda, DynamoDB and Cognito stay inside the always-free allowances at this size.
- **Claude:** about 10 to 25 cents per note, depending on how long it is and whether it searches the web. At 3 to 5 notes a day, roughly $10 to $25 a month. Typing events by hand costs nothing.
  - Based on Opus 5.5 at $4 per million input tokens and $20 per million output tokens, plus $10 per 1,000 web searches.
  - If that's too much, switching to a smaller model cuts it to a few dollars a month.

New AWS accounts start on a Free plan that suspends the account after 6 months or when its credits run out, so choose the **Paid plan** when you sign up. It still uses the free allowances.

## What Nil does himself

1. Create the AWS account (Paid plan) if you don't have one.
2. Put the Claude API key into Parameter Store.
3. Run the deploy from AWS CloudShell, entering the three email addresses.

Steps are in [DEPLOY.md](DEPLOY.md).

## Secrets

- No AWS keys, GitHub tokens or Claude keys are ever pasted into chat or saved in the code.
- The Claude key lives only in Parameter Store, encrypted, and only the app's Lambda can read it.
- The deploy runs in CloudShell, already signed in as you, so no AWS access keys are created.

## Not done yet

- Not yet deployed or tested against real AWS. The calendar logic has 25 automated tests, and the preview runs the same logic in the browser.
- The real Claude call hasn't run yet, since it needs your key.
