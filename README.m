# Environment variables

The server expects the following configuration values to be present, except when `NODE_ENV` is `development`:

- `UMAMI_HOST`
- `UMAMI_ID`

At least one of the following messenger configurations must also be provided:

- `TELEGRAM_BOT_NAME`
- `WHATSAPP_BOT_PHONE_NUMBER`
- `MATRIX_BOT_USERNAME`: Matrix address without the `@` (for example `joelbot:matrix.example`)
- `TCHAP_BOT_USERNAME`: Tchap address without the `@`
- `SIGNAL_CONTACT_LINK`: Signal username link of the bot's account (`https://signal.me/#eu/...`), or its phone number link (`https://signal.me/#p/+33...`). In a `.env` file only, put the value in quotes, because of its `#`: elsewhere, quotes would be part of the value and make it invalid. Without it, or if it has another form, Signal is not offered. Resetting the username link in Signal breaks the previous one: update this value at the same time.
