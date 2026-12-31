# Ratbags Workout Challenge

A phone-friendly web app for a monthly group workout challenge. One tap logs the day, everyone sees everyone's progress, and the group votes on a punishment for late or missed days.

- **Deadlines:** Each day ends at midnight in the time zone on that person's phone.
- **Sign-in:** People pick a name. There's no password, so only share the link with your group.
- **Workout:** Today shows the month's two workout options. The lists are at the top of `public/app.js`.
- **Sick days:** Someone else has to vouch by the end of the next day, or the day counts as missed.
- **Feed:** Workout photos, posts and missed days land here, and people can react or reply.
- **Polls:** They run for 48 hours. The person being punished can't vote, and ties are settled at random.

## How it's built

- `public/`: the screens, in plain HTML, CSS and JavaScript, plus the Barlow font (SIL Open Font License) and `hero-off.webp` and `hero-on.webp`, the barbell at the top of Today before and after logging
- `lib/core.js`: every rule, plus the database tables, which are created on first use
- `api/index.js`: the one server endpoint
- `build.mjs`: draws the home-screen icons

It runs on Vercel with a Postgres database. A shared copy of the data in Vercel's Runtime Cache answers phones that are only looking, so the database can sleep. If you edit the database by hand, the app can take up to an hour to notice, or until someone's next tap that saves something. The challenge dates are at the top of `lib/core.js`.

## Settings

- `DATABASE_URL`: the Postgres connection string (required)
- `HISTORY_JSON`: check-ins from before launch (optional; the format is in `api/index.js`)

## Run it locally

`DATABASE_URL=postgres://localhost/workout_dev node test/server.mjs` serves the app on port 3100. Open `/__now?t=2027-01-14T18:00:00Z` to move its clock.

## Tests

Use an empty local database, because the tests wipe it:

```
npm install
DATABASE_URL=postgres://localhost/workout_test node --test test/rules.test.mjs
```

## Contributing

- **Ideas and bugs:** open an issue.
- **Code:** fork the repository, make your change, run the tests and open a pull request. The owner reviews every change before it goes in.

Anything merged into `main` goes live within a minute or so. Pull requests don't get a test site, so check your change locally and add a screenshot if it changes how something looks.

This repository is public. Keep names, photos, check-ins and the group's link out of code, issues and screenshots.
