# X Agent

Your private tweet-drafting agent on Cloudflare (free plan).

- Every **30 minutes from 10:00 am to midnight IST** (28 times a day) it writes **one draft** in your voice and adds it to your **queue**.
- Drafts are **normal** (Groq, GPT-OSS 120B, free) or **spicy** (OpenRouter, Venice Uncensored, a few cents a month). The Persona tab's slider sets the mix (50/50 by default).
- Drafts are based on your **persona**, your **sample tweets**, your **topics** and your **hashtags** (one list for normal, one for spicy). Hashtags are only inspiration and are never added to the tweet. If a hashtag list is empty, the AI still drafts.
- **Automatic clean-up** of AI text: em dashes become commas, 'single quotes' become "double quotes", and labels like `dark humor:` at the start of a tweet are removed.
- You **approve** each draft with **Open in X**, which opens X's post box (or the X app on Android) with the text filled in. You press Post. Nothing ever posts by itself, and the paid X API isn't used.
- **Write** your own tweets (labelled **USER**), then post them now or save them to the queue.
- **Midnight clear** (12:00 am IST): AI drafts in the queue and everything in Posted are deleted. Your own **USER** tweets in the queue are kept. Skipped while paused.
- **Master pause** (the switch at the top) stops everything: no AI drafts, no AI calls, no midnight clear, and approving, posting and deleting are locked. Your queue is kept. Persona settings can still be edited while paused. When you resume, the drafts missed **today** are written too, about one a minute.
- **Safety filter** (always on): AI drafts that pair sexual content with minors or age wording, non-consent wording, or tag an account are blocked. So are AI drafts containing words on your never-list, and topics, hashtags and sample tweets containing those words are never sent to the AI.
- **Login** through Cloudflare Access (GitHub login or a one-time code to your email). The app also checks the login token itself, so if Access is ever switched off, it locks everyone out rather than opening up.
- Works in a **phone browser**. Add it to your home screen for quick access.

---

## Setup (about 30 minutes, once)

You need [Node.js 20 or newer](https://nodejs.org) on your computer.

### 1. Create a Groq key (free)
1. Sign up at https://console.groq.com
2. **API Keys → Create API Key**. Copy it somewhere safe for step 7.

### 2. Create an OpenRouter key (about $10, once)
1. Sign up at https://openrouter.ai
2. **Credits → add $10.** At this app's usage (about $0.50 a month) that lasts well over a year.
3. **Keys → Create key.** Give it a **credit limit** (e.g. $5), so a leaked key can't drain your balance. Copy it for step 7.

### 3. Install
Get the code (from your private GitHub repo), open a terminal inside the folder, and run:
```bash
git clone https://github.com/<your-username>/x-agent-cf.git
cd x-agent-cf
npm install
```
`seed.sql` isn't on GitHub (it holds your persona and samples). On a fresh computer, create it again or skip `npm run db:seed` in step 6 and fill in the Persona tab instead.

### 4. Log in to Cloudflare
```bash
npx wrangler login
```
A browser window opens. Approve it.

### 5. Create the database and image storage
```bash
npx wrangler d1 create x-agent-db
npx wrangler r2 bucket create x-agent-assets
```
The first command prints a `database_id`. Paste it into `wrangler.toml` in place of `PASTE_YOUR_DATABASE_ID_HERE`. The R2 bucket stores cover photos and wallpapers; its binding is already in `wrangler.toml`.

### 6. Create the tables and load your starter samples
```bash
npm run db:init
npm run db:seed
```

### 7. Add your API keys as secrets
These are stored encrypted in Cloudflare, never in the code:
```bash
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put OPENROUTER_API_KEY
```
(Paste each key when asked. If it says the Worker doesn't exist yet, answer yes to create it.)

### 8. First deploy
```bash
npm run deploy
```
It prints your app's address, like `https://x-agent.<your-subdomain>.workers.dev`. If you open it now, you'll see "Login is not set up yet". That's expected: the app stays locked until step 9.

### 9. Turn on the login (Cloudflare Access, free)
1. In the Cloudflare dashboard, open **Zero Trust**. The first time, it asks you to pick a **team name** and a plan: choose the **Free** plan. Your team domain is `<team-name>.cloudflareaccess.com`.
2. Go to **Access → Applications → Add an application → Self-hosted**.
3. Application domain: your app's address from step 8 (`x-agent.<your-subdomain>.workers.dev`).
4. Add a **policy**: Action **Allow**, Include → **Emails** → your email address.
5. Login method: **GitHub** (add it under **Settings → Authentication → Login methods**) or **One-time PIN** (a code is emailed to you). Save. Whichever you use, the email it gives must match `ALLOWED_EMAIL`.
6. Open the application you just made and copy its **Application Audience (AUD) Tag**.
7. In `wrangler.toml`, fill in:
   ```toml
   ALLOWED_EMAIL = "you@example.com"
   ACCESS_TEAM_DOMAIN = "<team-name>.cloudflareaccess.com"
   ACCESS_AUD = "<the AUD tag>"
   ```
8. Deploy again:
   ```bash
   npm run deploy
   ```

Cloudflare moves menus around now and then. If a name differs, look for "Access" and "Applications" in Zero Trust. Your Worker's own settings page may also offer a one-click "Cloudflare Access" toggle for its workers.dev address. Either way works, as long as you copy the AUD tag into `wrangler.toml`.

### 10. Open it
Go to your app's address, log in, and you're in. Add it to your phone's home screen for quick access.

Then open the **Persona** tab and replace the starter samples with your real tweets, and add hashtags if you like. Better samples give better drafts.

### 11. Save the code to a private GitHub repo
In VS Code: **Source Control** (`Ctrl+Shift+G`) → **Publish Branch** → **Publish to GitHub private repository**.

`.gitignore` keeps `seed.sql` (your samples), `.dev.vars`, any `.env` file, `.wrangler/` and `node_modules` out of GitHub. Your API keys are Cloudflare secrets and are never in the code.

After later changes: in Source Control, type a message, then **Commit & Push**.

### 12. Automatic deploys from GitHub
The Worker is connected to this repo with Cloudflare **Workers Builds** (Worker → Settings → Builds). Every push to `main` deploys the app automatically within a minute or two, so you don't need to run `npm run deploy`. Build history is under the Worker's **Deployments** tab. Preview builds are off, so the app keeps a single address behind Access.

Only pushed changes go live: edits on your computer do nothing until they're pushed.

---

## Daily use

| You want to… | Do this |
|---|---|
| Post a draft | Queue → **Open in X** → press Post in X |
| Fix a draft first | **Edit** → Save → Open in X |
| Skip a draft | **Reject** (can be restored from "Blocked & rejected") |
| Opened in X but didn't post | Posted → **Move back to queue** (before midnight) |
| Get a draft right now | Queue → **+ Normal** or **+ Spicy** |
| Write your own tweet | **Write** tab → post now or save to the queue (shows as **USER**) |
| Delete one blocked or rejected draft | Blocked & rejected → **Delete** |
| Empty the blocked and rejected list | Blocked & rejected → **Clear list** → confirm |
| Steer the AI's themes | Persona → topics and hashtags (normal and spicy) → Save |
| Set a header banner | Persona → **Cover photo** → tap to upload → drag to crop → Crop & save → Save persona |
| Set a page wallpaper | Persona → **Wallpaper** → tap to upload → drag to crop → Crop & save → Save persona |
| Stop everything | Tap the **Running** switch → it turns red: **Paused** |
| Change the mix | Persona → slider (0–100% spicy) → Save |
| See what happened | **Activity** tab (every run, pause, midnight clear and error) |

**What gets deleted, and when:**

| | Deleted |
|---|---|
| AI drafts in the queue | At midnight IST |
| Everything in Posted (AI and USER) | At midnight IST |
| Your USER tweets in the queue | Never automatically |
| Blocked and rejected drafts | After 30 days, or when you delete them |
| Activity log | After 14 days |

Deleted tweets are gone for good. The midnight clear is skipped while the app is paused.

## Costs

| Item | Cost |
|---|---|
| Cloudflare (Workers, D1, R2, timer, Access) | Free |
| Groq (normal drafts) | Free |
| OpenRouter (spicy drafts) | About $0.50 a month, from the one-time $10 credit |
| Posting (Open in X) | Free |

## Changing things

- **Hours:** `ACTIVE_START` / `ACTIVE_END` in `wrangler.toml` (IST). If you go outside 09:30–00:00 IST, also widen the `crons` line. The 00:00 IST run (18:30 UTC) is the midnight clear, so keep it in the `crons` line, and keep it running every minute so missed drafts can catch up.
- **Models:** `NORMAL_MODEL` (any Groq model ID) and `SPICY_MODEL` (any OpenRouter model ID) in `wrangler.toml`.
- After any change to `wrangler.toml` or the code: commit and push. Cloudflare deploys it (step 12).

## Troubleshooting

Check the **Activity** tab first.

| Message | Fix |
|---|---|
| `Groq 429` | Groq's free rate limit was hit. It retries at the next slot. |
| `OpenRouter 402` | Out of credit: top up on OpenRouter. |
| `… is not set` | Run `npx wrangler secret put …` for that key (step 7). |
| "Login is not set up yet" | Finish step 9 and deploy again. |
| "This account is not allowed" | `ALLOWED_EMAIL` doesn't match the email you logged in with. |
| A spicy model stops working | OpenRouter retires models sometimes. Pick another in `SPICY_MODEL`. |

Live server logs: `npm run logs`.

## Security notes

- **Access token checked in the app:** every request's Access token is verified in code (signature, audience, issuer, expiry, email). The app fails closed.
- **Protected address:** preview URLs are off, so there is no second address that skips Access.
- **Request protection:** state-changing requests must be same-origin JSON (CSRF guard). Pages carry a strict Content-Security-Policy, and drafts are always displayed as text, never as HTML.
- **Keys:** stored as Cloudflare secrets. Keep a credit limit on the OpenRouter key, and rotate keys if you ever suspect a leak.
- **Safety filter limits:** the filter is a keyword backstop, not a guarantee. Reading each draft before you post is the real control.

## Test on your own computer (optional)

```bash
cp .dev.vars.example .dev.vars    # test mode: no login, mock AI
npm run db:local
npm run dev                       # open http://localhost:8787
```
Run a scheduled slot by hand: `curl "http://localhost:8787/cdn-cgi/handler/scheduled?time=<epoch-ms>"`.

## Files

| File | What it does |
|---|---|
| `src/index.js` | Routes, API, master pause, 30-minute timer, midnight clear |
| `src/ai.js` | Prompts, calls to Groq / OpenRouter, text clean-up |
| `src/safety.js` | Safety filter |
| `src/auth.js` | Cloudflare Access token check |
| `src/ui/` | Dashboard (HTML + JavaScript) |
| `schema.sql` | Database tables |
| `seed.sql` | Starter persona and samples (not pushed to GitHub) |
| `wrangler.toml` | Cloudflare settings (Workers, D1, R2, crons) |
