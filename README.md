# Prospectly

**AI-powered candidate sourcing without the expensive subscriptions. Search smarter, discover qualified candidates and only pay for the profiles you need.**

https://tryprospectly.com

Describe a role (or pick one of your open jobs from your careers site, or paste a job link) and Prospectly plans the search, finds people
who truly fit, screens every profile with Claude, and ranks a shortlist with the reasoning behind each match. You
pay only for the new profiles you unlock; profiles you've unlocked before are reused for free, and market insights
cost nothing.

- `/` is the marketing landing page (hero, how it works, features, pricing, FAQ): `public/index.html`, `public/landing.css`.
- `/app` is the sourcing app: `public/app.html` (Netlify serves it via a rewrite in `netlify.toml`).
- `/admin.html` is the search log.

## The Problem

Recruiters live in boolean search. Every day, they build long strings of AND/OR/NOT logic to find candidates across sourcing platforms — and it's one of the most painful parts of the job.

A typical boolean string for a senior software engineering role might look like this:

```
("software engineer" OR "software developer" OR "SDE") AND ("Java" OR "Python" OR "Go") AND ("distributed systems" OR "microservices") AND ("AWS" OR "GCP" OR "Azure") NOT ("intern" OR "junior" OR "entry level")
```

The problems compound fast:

- **Steep learning curve.** Junior recruiters take months to get comfortable writing effective booleans. Senior recruiters hoard their best strings like trade secrets.
- **Brittle logic.** Miss one synonym, one title variation, one regional spelling — and you silently lose candidates from your results. There's no feedback loop telling you what you missed.
- **Time sink.** Recruiters report spending 30–45 minutes building and refining a single complex search string before they even start reviewing profiles.
- **All-or-nothing precision.** Boolean is binary. There's no concept of "close match" or weighted relevance. A candidate either hits every keyword or they don't show up at all.
- **No semantic understanding.** Boolean treats "built scalable payment systems" and "payments infrastructure engineer" as completely unrelated strings — even though any recruiter would recognize them as the same skillset.

The net effect: recruiters under-search (too narrow, missing qualified candidates) or over-search (too broad, drowning in noise), and the platform gets blamed for "bad results" when the real issue is the query interface itself.

## The Idea

What if a recruiter could just describe what they're looking for in plain English?

> *"I need a senior backend engineer with 5+ years of experience in distributed systems. They should know Java or Go, have cloud experience, and ideally have worked at a high-growth startup. No consultants."*

And an LLM could translate that into a structured, optimized search — handling synonym expansion, title variations, seniority inference, and exclusion logic automatically?

That's what this prototype explores.

## Goal

Build a working proof of concept that demonstrates how LLMs can sit between a recruiter and a search engine to:

1. **Parse natural language** job requirements into structured search intent
2. **Expand synonyms and variations** that a recruiter might miss (title variants, regional terminology, adjacent skills)
3. **Generate optimized search queries** with proper boolean logic, weighting, and exclusions
4. **Explain the search back** to the recruiter in human-readable terms so they can review, adjust, and trust the output

This is not about replacing boolean — it's about making it accessible to every recruiter, not just the ones who've spent years mastering the syntax.

## Status

🚧 **Early prototype**: Prospectly (below) is working.

## Built With

- Built with Claude as an AI pair-programmer
- More details on stack and architecture coming as the prototype takes shape

## About

I'm a product leader working in AI and recruiting technology. I built this prototype to explore a question I keep running into: why are we still asking recruiters to write code-like syntax to do their core job? This is a personal learning project, not affiliated with any employer.

---

## Prospectly (working prototype)

Describe a role in plain English and get a shortlist of the top 10 candidates from
[People Data Labs](https://www.peopledatalabs.com/), screened and ranked by Claude, with
reasoning for each one.

### How it works

1. **Plan:** Claude reads your job brief and writes a search plan: title variants and synonyms,
   must-have vs. nice-to-have skills, seniority, years of experience, location, exclusions, and
   the criteria it will use to judge fit.
2. **Search:** The plan becomes a People Data Labs Person Search (Elasticsearch) query. When the role
   needs domain experience (e.g. HR tech), Claude lists the companies that define that domain and the
   first search steps require having worked at one of them, current or past. PDL tags most companies
   with generic industries and skills lists are self-reported, so employers are the reliable signal; this
   turns thousands of generic matches into a short, relevant list.
   Location uses a **commute radius** (default 20 miles, set next to Location in the form). PDL has no
   distance search, so Claude lists the towns around the job location with driving distances and the
   first steps require living in one within the radius (matched with its state). It then widens one step
   at a time (titles without the domain, then the metro area, the state, the country) only if the pool
   is too small.
3. **Screen:** Claude reviews every profile it pulled (10 new by default, plus any saved matches) against your brief, using
   a consistent rubric: current role, trajectory, recency, seniority, must-haves and location.
   Title keyword matches alone don't count as a fit.
4. **Shortlist:** Candidates who meet your must-haves rank first, then by fit score. You get the top 10.

The UI shows live progress, the search strategy and the raw PDL queries ("How I searched"), and a card
for each candidate with score, verdict, why they fit, strengths, gaps, full work history, education,
skills, and LinkedIn and contact details when PDL has them. You can star candidates, filter by verdict
and export to CSV. Your job brief draft is saved in your browser.

### Setup

```bash
npm install
cp .env.example .env      # add PDL_API_KEY and ANTHROPIC_API_KEY
npm start                 # http://localhost:3000
```

To preview the UI with generated sample data (no API calls and no credits used):

```bash
DEMO_MODE=true npm start
```

### Starting a search

The page opens on **Start a search** with three choices:

- **Your jobs:** paste your careers site (or a Greenhouse, Lever, SmartRecruiters, Ashby, Workable or
  Recruitee board link, or just the company name) and Prospectly lists your open jobs from that ATS's free
  public job-board API (`lib/ats.js`, served at `/api/ats/jobs`). Picking a job reads its full posting and
  fills in the brief. No credentials or partner deals are needed, but only publicly posted jobs show up.
  Workday links are recognized but not supported yet. The connection is remembered in the browser.
  "Try sample requisitions" shows three demo reqs (`lib/workday.js`).
- **Job link:** paste or drag in a job posting URL (LinkedIn job links included), or paste the posting text. LinkedIn sometimes blocks automated reads; the recruiter is then asked to paste the description. `/api/import-job` fetches the page (public
  http(s) addresses only; private networks and redirects to them are refused), prefers the schema.org
  JobPosting data most careers sites embed, and has Claude turn it into the form's fields.
- **New job:** a blank form.

The form shows where the job came from ("From Stripe on Greenhouse · Account Executive") with a **Change** link, and the
source is recorded in the admin search log.

### Typeahead and spelling fixes

Job title, location and skills fields suggest values as you type (`/api/suggest`), using PDL's
Autocomplete API: free (no credits) but limited to 60 calls a minute and 1,000 a day, so results are
cached (in memory, in the `suggest-cache` Blobs store, and in the page) and requests wait for a typing
pause. Rare entries that are usually typos are hidden. When a field loses focus, and after a job is
prefilled, `/api/check-terms` has Claude flag misspellings, shown as "Did you mean …?" with a Fix button.

### Unusual job titles

Clients often invent titles ("Director of AI products and tech badass") that almost no candidate has on
their profile, so a search on them finds very few people. When the title field loses focus, or a job is
prefilled, `/api/title-check` looks up how many profiles use that exact title (free autocomplete). Under
300, Claude proposes the standard titles people in that role actually use, each checked against real
profile counts; the recruiter taps one to swap it in or keeps their own. If they try to search with the
unusual title, the button first asks them to confirm ("Search anyway"). The search planner is also told
to base the search on what the job is, not on unusual wording in the title.

### Market insights (no credits)

After a search, **Shortlist | Market insights** switches to a dashboard built without spending credits:

- **Market size:** people matching each search step (totals returned free with the search's paid call).
- **Title market:** how many profiles carry each title in the search (free autocomplete).
- **Talent profile** from profiles already unlocked (this search plus matching profiles in the library):
  current and past employers, industries, top skills, time in current role, typical time per job, total
  experience, seniority, education and where they live. Labeled as a sample; it grows with the library.
- **Salary:** official US Bureau of Labor Statistics (OEWS) wage percentiles and employment for the role's
  occupation in the job's metro area when `BLS_API_KEY` is set (free key: https://data.bls.gov/registrationEngine/),
  cached 30 days; otherwise a clearly labeled Claude estimate. Claude maps the role to its SOC occupation
  code and the location to its metro (CBSA) code.

Open job postings (true demand) aren't included; employer lists show who currently employs the talent.

### Weighted scoring

Claude grades every candidate 0–100 on each factor separately; the app combines the grades with
weights (`lib/scoring.js`), so the ranking is predictable and tunable. Defaults:

| Factor | Weight | Notes |
|---|---|---|
| Current title | 30 | Their current job vs. this role |
| Location | 20 | Ignored for remote roles (its weight is spread across the rest) |
| Past titles | 15 | Relevant earlier roles, recent ones count more |
| Skills | 10 | |
| Education | 10 | 50 when no degree is listed and none is required |
| Experience level | 10 | Years and seniority |
| Industry | 5 | |

Missing a must-have costs 15 points. Verdicts follow the final score: strong ≥ 90, good ≥ 75,
possible ≥ 55. Adjust the weights per search under **Scoring weights** in the form; each candidate
card shows the grade and weight for every factor.

### Admin: search log

`/admin.html` (linked as **Admin** in the header) lists every search: when it ran, the job brief,
how many people matched in PDL, how many were screened (saved vs. new), credits spent, and the top
candidate. Click a search to see its full brief, the search strategy, each search step, and every
candidate it returned with score, verdict and source; shortlisted ones are highlighted. Totals at the
top show searches, credits spent, saved profiles, and credits left. The page is behind the site
password; set `ADMIN_PASSCODE` in Netlify to require an extra passcode for it.

### Cost notes

- **People Data Labs:** one credit per profile returned. Each search buys at most **10 new profiles**
  by default ("Max new profiles to buy from PDL" in the form). The total number of matching people
  comes back free with that call (PDL charges per profile returned, and rejects count-only `size: 0`
  requests), so results read "Top 10 of N people who match". Credits left on your PDL account are
  read from PDL's response headers and shown in the form.
- **You never pay for the same profile twice.** Every profile bought from PDL is saved (Netlify Blobs
  store `pdl-profiles`; `.data/` locally). Each search first reuses saved profiles that match, then
  buys only what's missing, sending saved ids with a relevant title to PDL as exclusions (up to PDL's limit of 1,000 per query). If
  saved profiles already fill a healthy pool (at least 2× the shortlist), no PDL call is made.
  Results show which candidates were reused (Saved) and which were bought (New), plus the credits used.
  Saved profiles older than `PROFILE_CACHE_MAX_AGE_DAYS` (default 365) are ignored.
- **Claude:** one planning call plus one screening call per 20 candidates (run in parallel).
  It uses `claude-sonnet-5-5` for search planning, ranking and outreach drafts and `claude-haiku-5-5` for lighter tasks (places, job import, title checks, insights); set `CLAUDE_MODEL` / `CLAUDE_MODEL_LIGHT` to change them.

### Project layout

```
server.js          Express server; streams agent progress to the UI as NDJSON
lib/agent.js       The pipeline: plan → search → screen → shortlist
lib/claude.js      Claude calls (structured outputs): search planner and candidate ranker
lib/pdl.js         PDL query builder with step-by-step widening, API client, profile compaction
lib/demo.js        Offline sample data for DEMO_MODE
public/            The web UI (plain HTML/CSS/JS)
```

### Deploying on Netlify

The Netlify project is linked to this GitHub repo, so every push to the production branch deploys automatically.

`netlify.toml` serves `public/` as the site and `netlify/functions/` as the API:

- `POST /api/source/start` is a **background function** (up to 15 minutes), because a full run takes
  longer than the 60-second limit for normal functions. It saves progress and the shortlist to Netlify Blobs.
- `GET /api/source/status?id=…` returns that progress; the UI polls it every 2 seconds.
- `GET /api/config` tells the UI which API keys are set.

Set `PDL_API_KEY` and `ANTHROPIC_API_KEY` under **Project configuration → Environment variables**
(scope must include Functions), then redeploy: functions only pick up variables at deploy time.
The local Express server (`npm start`) exposes the same endpoints with an in-memory store.

## Accounts (sign in / sign up)

Prospectly uses Supabase Auth with **Google** and **email magic links**. "Start sourcing" opens `/app`;
visitors who aren't signed in go to `/signup` (`/login` is the same page with sign-in copy). After the
first sign-in, a one-time step asks for name, company and role and saves it to `public.profiles`.

- Browser: `public/auth.js` (adds the access token to every `/api` call), `public/login.html` + `login.js`.
- Server: `lib/auth.js` checks the token on every `/api` route except `/api/config` and the admin log.
  Each search is saved with its owner and only that user can read its results.
- Setup: create a Supabase project, run `supabase/migrations/001_profiles.sql`, then set
  `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Netlify. In Supabase → Authentication → URL
  Configuration, set the Site URL and add `https://<your-domain>/login` to the redirect URLs. Turn on
  the Google provider with a Google OAuth client, and add custom SMTP (e.g. Resend) so magic-link
  emails reach everyone, not just your Supabase team.
- Without the two variables (local dev, demo mode) sign-in is off and the app is open.

### Branded sign-in emails

`supabase/templates/confirm-signup.html` and `magic-link.html` are the Prospectly-branded emails. Paste
them into Supabase → Authentication → Email Templates ("Confirm signup" and "Magic Link"). Subjects:
"Confirm your email for Prospectly" and "Your Prospectly sign-in link". The sender name and address
come from custom SMTP (Authentication → Emails → SMTP settings), e.g. Resend with `hello@tryprospectly.com`.

## Credits, candidates and the shared talent library

- **Shared library (internal):** every profile Prospectly buys from People Data Labs is kept in the
  `pdl-profiles` store and reused by all accounts, so the same person is never bought twice. Users
  never see it. Profiles older than a year stay in use but are flagged in the separate
  `enrichment-needed` store for a future refresh job (`PROFILE_ENRICH_AFTER_DAYS`, default 365).
- **Credits (per account):** a candidate costs 1 credit the first time it's shown to an account,
  whether it was just bought or came from the library. After that it's theirs, free in later
  searches. New accounts get `STARTER_CREDITS` (default 10). Add credits in the admin page.
- **Candidates page (`/candidates`):** every candidate an account has unlocked, kept forever, with
  search and sort, plus Projects (each search and its shortlist) and a full-profile drawer.
- Stores: `accounts` (credits ledger, candidates, projects per user), `user-state` (workspace).
- What a recruiter receives from `/api/source/status` is filtered by `publicRun()`: no library
  counts, data-provider balance or queries.

## Payments (Stripe)

Recruiters buy credit packs in Prospectly (Stripe-hosted Checkout) and can turn on **auto
top-up**: when their balance drops below a level they pick (5, 10, 25 or 50 credits), their saved
card is charged off-session for the pack they chose. If a top-up charge fails, auto top-up pauses
and the reason is shown in the Buy credits window. No invoices or subscriptions.

- `lib/billing.js`: packs, Checkout Sessions (`/api/billing/checkout`, with `setup_future_usage`
  when auto top-up is ticked), auto top-up (`/api/billing/auto-topup`, checked after every search),
  and webhooks (`/api/stripe/webhook`: `checkout.session.completed`,
  `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
  `payment_intent.succeeded`, `payment_intent.payment_failed`). Every credit grant is keyed to the
  Stripe object id, so it applies once.
- Going live only needs the live secret key in `STRIPE_SECRET_KEY`. On the first live checkout,
  Prospectly creates the live credit-pack prices and its own live webhook endpoint
  (`ensureWebhook`), keeping the webhook's signing secret server-side in Supabase
  (`accounts` store, `cfg/stripe-webhook/live`). `STRIPE_WEBHOOK_SECRET` is still accepted.
- `scripts/stripe-setup.mjs`: creates the Products/Prices (lookup keys `prospectly_credits_*`) and
  the webhook endpoint, or updates its events. Safe to re-run.
- Netlify env: `STRIPE_SECRET_KEY` (secret; a restricted `rk_` key is better), `STRIPE_WEBHOOK_SECRET`
  (secret), `STRIPE_PUBLISHABLE_KEY`.
  Optional `STRIPE_MANAGED_PAYMENTS=true` to make Stripe the merchant of record.

## Admin page

`/admin.html` (search log, accounts, adding credits) is for Next Hustle staff. Admins sign in like any
user (emailed code/link or Google); the server then allows only verified `@nexthustle.com` emails on
the list in `ADMIN_EMAILS` (default `alec@nexthustle.com,greg@nexthustle.com`). Anyone else sees
"Next Hustle admins only". Locally, with sign-in off, it's open.

## One record per person (the shared library)

Every person has exactly one record, `p/<pdl id>` in the `pdl-profiles` store, in PDL's format.
Everything Prospectly pays for about them is merged into it (`lib/library.js`), so it gets
richer over time and is never bought twice, for any user:

- **PDL search:** every profile PDL returns (and charges for) is saved whole, all fields, right
  after the search, whether or not it's shortlisted. Later searches check the library first and
  tell PDL to skip those people. Old profiles are queued in `enrichment-needed`, never deleted.
- **PDL contact lookups:** the fresh record replaces the PDL fields, keeping what other sources added.
- **FullEnrich:** personal emails and mobiles go into PDL's contact fields, and anything PDL was
  missing or hid on our plan (headline, summary, location, LinkedIn, languages, and job or school
  history if PDL had none) is filled in. Skills are combined. Existing values are never overwritten.
- `_sources` says which source added data and when; `_filled` lists fields filled by another source.
- `contact-cache` (`x/<id>`) holds only lookup state (what's been checked, lookups in progress).
  The next recruiter to unlock that person is served from the library record: they pay their
  credits, Prospectly pays nothing.

## Data storage

App data lives in Supabase Postgres (the `prospectly` project, Next Hustle org) when
`SUPABASE_URL` and `SUPABASE_SECRET_KEY` (server-only, Netlify secret) are set; otherwise in
Netlify Blobs, and in `.data/` locally. See `lib/store.js`.

- `public.kv`: one row per record, grouped by `store` (accounts, user-state, pdl-profiles,
  contact-cache, company-directory, suggest-cache, sourcing-runs, enrichment-needed).
- `public.credit_apply(...)`: every credit change (unlocks, contact reveals, purchases, admin
  grants) happens in one locked step, refuses overspending, and applies a payment ref once.
- `public.credit_ledger`: permanent history of every credit change.
- Views for browsing and SQL: `app_accounts`, `app_candidates`, `app_projects`,
  `app_pdl_profiles`, `app_companies`.
- RLS is on with no policies: only the server key (and the Supabase dashboard) can read or write.

The move from Netlify Blobs was completed on 2026-11-26 (every record copied, none failed). The old
Blobs data is left in place as a read-only backup; setting `LEGACY_BLOBS=true` would read from it
again for anything missing in Supabase.

## Company logos

Companies and schools on candidate cards, work history and the Candidates page show their logo from
the Brandfetch Logo API (`BRANDFETCH_CLIENT_ID`, a public client ID that's meant for browser code).
Logos load straight from Brandfetch's image server, as their terms require (no copying or
re-hosting), so the images themselves are never stored. What is stored is a shared company
directory (`company-directory`): every company/school name -> website pair seen in the PDL records
searches buy. Each search adds to it and uses it to fill any job or school missing a website before
results are shown, and Jobs/Projects cards use it to find the hiring company's website. Without a
logo, the company's initials show instead.

## Feedback from the hiring manager and team

**Share for feedback** (on the Jobs/Projects page and the search results) creates a private link
(`/review/<token>`) to a job's candidates: the ones added to the project, or all results if none
were added. Anyone with the link can vote **Yes / Maybe / No** and comment on each person without an
account; they never see contact details, the recruiter's notes or credits. Votes and comments show
for the recruiter as chips on candidate cards and rows, and in full in the profile. The recruiter
can turn the link off at any time (`lib/share.js`; stored as `share/<token>`, `shr/<uid>/<project>`
and `fb/<uid>/<project>` in the accounts store).

- **Notifications:** new feedback shows as an "N new feedback" badge on the job until the recruiter
  opens it, and a digest email goes out once a reviewer has been quiet for 5 minutes (scheduled
  function `feedback-digest`, every 10 minutes; `lib/notify.js`; needs `RESEND_API_KEY`).
- **Feedback shapes scoring:** searching again for a job passes the team's Yes / No votes (with
  comments) and the recruiter's own Add-to-project picks (with notes) to the AI ranker as calibration
  examples, described by role and background only, never names (`lib/calibration.js`). Results
  say "scored using your team's feedback on N earlier candidates".

## Writing style memory

Each recruiter has a short, editable style guide (menu → **Writing style**) that **Draft with AI**
follows, along with up to two of their own recent messages as examples (`lib/style.js`, stored at
`s/<user id>` in the accounts store). It's learned from messages they write or substantially rewrite
themselves: when they copy or send a message in Reach out, it's saved as a sample unless it's
mostly an unchanged AI draft. Claude refreshes the guide after the first sample and every two new
ones (tone, length, opening, sign-off, habits, things to avoid; no candidate or company details).
Recruiters can edit the guide, switch learning off, or forget their samples.

## GitHub activity

Candidates whose PDL record has a GitHub link show a "GitHub · Active" tag on their card and a
GitHub activity section in their profile: public contributions in the last year (Very active 400+,
Active 100+, Occasional 15+, else Quiet), public repos, stars, main languages and top projects.
`lib/github.js` makes one GitHub GraphQL call per person, cached for a week in the shared
`suggest-cache` store. Needs `GITHUB_TOKEN` (a token with no extra permissions; public data only).
Free for recruiters.

## Reaching out

Each candidate has **Reach out** (results cards and the candidate drawer): contact details and an
AI-drafted email or LinkedIn message (free) the recruiter can edit, copy, open in their email app or
paste into LinkedIn. Contact details are unlocked there, and the recruiter picks what to unlock:
a **personal email** (`CONTACT_EMAIL_COST`, default 1 credit) and/or a **mobile number**
(`CONTACT_PHONE_COST`, default 3 credits). They're charged only for what's found, once per account.
Work emails are shown free but flagged as not recommended. Search results never include emails or
phones; they're only unlocked here.

Sources are tried cheapest first, and only for the fields still missing:
1. Prospectly's own pool: contact details already found for anyone (`contact-cache`) or already in a
   purchased profile (`pdl-profiles`). Free to us; the recruiter is still charged.
2. People Data Labs person enrich, only when `PDL_INCLUDES_CONTACTS=true` and the library copy has
   contact fields hidden by the data plan. Every candidate already came from PDL, so otherwise this
   would pay again for the same record.
3. FullEnrich (`FULLENRICH_API_KEY`), asked only for the missing fields. It takes about a minute, so
   it runs in the background and the Reach out sheet asks again every 5 seconds. FullEnrich bills
   only for what it finds.
