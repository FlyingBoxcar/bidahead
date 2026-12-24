# Cleaning Bids

Finds federal cleaning jobs that companies can bid on, contracts that end soon, and what past ones paid. Runs on your computer.

    npm start        # then open http://localhost:4400
    npm run update   # get new data without opening the app
    npm test

Needs Node 24 or newer. Nothing to install and no keys. While it's on, it checks for new data about once a day. The first check takes 10 to 20 minutes because the government's file is big and slow.

## Where the data comes from
- **Open bids:** SAM.gov's public file of every open federal listing.
- **Ending soon and past prices:** USAspending.gov, cleaning contracts (NAICS 561720) with activity in the last year.

## Orange County
`local.json` lists city cleaning contracts near Aliso Viejo, read by hand from council papers. It's private and not in this repo, so the Orange County page is empty without it.

## What to bid
`price.js` guesses what a job will sell for from its size, visits a week, local wage and kind of place. It learned from 204 past jobs in `jobs.json`. Their sizes were read from the job files before their prices were looked at.

Real test: two rounds on jobs it hadn't learned from, 58 and then 50. 75 of the 108 sold inside the range, and the middle guess was typically 30% off (31% in the first round, 27% in the second). It's a check on your own number, not the number to send.

We also tried the building's last contract price, number of restrooms, the start date and a second kind of model. Together they got 24% on the same 50 jobs, so they weren't worth the extra lookups. Going from 40 to 160 jobs only took the miss from 30% to 26%, so more data alone won't get it to 10%.

## Good to know
- Only federal jobs. City, county, state and school bids aren't included.
- "A year" is the full contract price divided by its full length, counting every option year.
- Contracts given out without competition, and work under bigger contracts, are left out of Ending soon and Past prices.
- If a listing leaves the place blank, the app guesses from the text and says so.
- Customers are saved only in `data.db` on this computer.

## Files
- `price.js` and `jobs.json` guess prices. `sources.js` downloads, `bids.js` and `places.js` make sense of it, `update.js` saves it, `server.js` and `public/` show it.
