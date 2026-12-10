# ZOOKA Collections (Stripe App)

Arabic/English assistant inside the Stripe Dashboard. It answers one question: **which overdue invoices should I follow up today, and with what message?**

- **Read-only.** Permissions: `invoice_read`, `customer_read`. The app never sends, writes, or stores anything, and no invoice data leaves Stripe. The ranking and drafts run inside the app.
- **Ranking.** Open invoices with an amount remaining and a passed due date. The score grows with the amount owed and the days overdue (capped at 120). Invoices with many retry attempts score lower, because Stripe's own reminders already cover them.
- **Drafts.** One follow-up per invoice, in Arabic or English. The merchant copies and sends it after review.

## Develop
```
npm install
stripe apps start        # needs `stripe login` on the ZOOKA AI account
npm test                 # ranking + drafts unit tests
stripe apps upload       # upload for test/review
```

## Pilot gate (owner plan, 2026-12-10)
Five merchants install it. If at least three return on their own the following week and use the list, prepare public submission.

## Listing requirements (Stripe)
English listing, a permissions explanation, privacy policy (https://zooka-ai.com/privacy), and support (info@zooka-ai.com). No third-party sign-in in v1.
