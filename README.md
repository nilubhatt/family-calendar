# Family Calendar

A private shared calendar for Nil, Marian and Sabrina. Claude turns rough notes, flyers, PDFs and photos of school emails into events, and the parents can see whether Sabrina has seen each change.

- [Plan, features and monthly cost](docs/PLAN.md)
- [Deploy step by step](docs/DEPLOY.md)

## Layout

- `web/` the app (an installable PWA). `web/js/service.js` holds the calendar rules, shared by the server and the preview.
- `server/` the AWS Lambda: API, sign-in checks, DynamoDB, phone alerts and the Claude call.
- `template.yaml` the AWS setup (SAM).
- `tests/` run with `npm test`.
- `npm run preview` builds `dist/preview.html`, a one-file preview with sample data and a switch to see it as Nil, Marian or Sabrina.

No secrets live in this repo. The Claude API key is kept in AWS Parameter Store.
