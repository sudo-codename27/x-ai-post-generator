# X (Twitter) AI Post Generator

An AI agent that drafts X (Twitter) posts in your own voice, on Cloudflare's free plan. It writes drafts on a schedule, you review them, and one tap opens X with the post filled in. It never posts by itself.

> **Bring your own keys.** This repo contains no API keys, emails or account IDs. You add your own during setup, and your API keys are stored as encrypted Cloudflare secrets, never in the code.

> **Content note:** besides normal posts, the app has an optional **spicy** lane for adult (18+) humour with built-in safety limits. Set the Persona slider to 0% spicy to turn it off.

- Every **30 minutes from 10:00 am to midnight IST** (28 times a day) it writes **one draft** in your voice and adds it to your **queue**.
- Drafts are **normal** (Groq, GPT-OSS 120B, free) or **spicy** (OpenRouter, Venice Uncensored, a few cents a month). The Persona tab's slider sets the mix (50/50 by default).
- Drafts are based on your **persona**, your **sample tweets**, your **topics** and your **hashtags** (one list for normal, one for spicy). Hashtags are only inspiration and are never added to the tweet. If a hashtag list is empty, the AI still drafts.
- **Automatic clean-up** of AI text: em dashes become commas, 'single quotes' become "double quotes", and labels like `dark humor:` at the start of a tweet are removed.
- Tweets stay within X's **280 characters**: an AI draft that comes out longer is rewritten or trimmed, and you get a warning when your own tweet reaches the limit.
- You **approve** each draft with the **X** button, which opens X's post box (or the X app on Android) with the text filled in. You press Post. Nothing ever posts by itself, and the paid X API isn't used.
- **Write** your own tweets (labelled **USER**), then post them now or save them to the queue.
- **Midnight clear** (12:00 am IST): AI drafts in the queue and everything in Posted are deleted. Your own **USER** tweets in the queue are kept. Skipped while paused.
- **Master pause** (the switch at the top) stops everything: no AI drafts, no AI calls, no midnight clear, and approving, posting and deleting are locked. Your queue is kept. Persona settings can still be edited while paused. When you resume, the drafts missed **today** are written too, about one a minute.
- **Safety filter** (always on): AI drafts that pair sexual content with minors or age wording, non-consent wording, or tag an account are blocked. So are AI drafts containing words on your never-list, and topics, hashtags and sample tweets containing those words are never sent to the AI.
- **Login** through Cloudflare Access (GitHub login or a one-time code to your email). The app also checks the login token itself, so if Access is ever switched off, it locks everyone out rather than opening up.
- **Cover photo and wallpaper:** upload your own header banner and page background, cropped in the app and stored in Cloudflare R2.
- Works in a **phone browser**. Add it to your home screen for quick access. Page zoom is turned off, so it feels like an app.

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
```bash
git clone https://github.com/sudo-codename27/x-ai-post-generator.git
cd x-ai-post-generator
npm install
cp seed.example.sql seed.sql
```
`seed.sql` holds your starter persona and sample tweets. Edit it to sound like you (or edit everything later in the Persona tab). It's in `.gitignore`, so your copy never reaches GitHub.

### 4. Log in to Cloudflare
```bash
npx wrangler login
```
A browser window opens. Approve it.

### 5. Create the database and image storage
First enable **R2** in the Cloudflare dashboard (**R2 Object Storage**). It may ask for a payment method, but this app stays well within the free tier. Then run:
```bash
npx wrangler d1 create x-agent-db
npx wrangler r2 bucket create x-agent-assets
```
The first command prints a `database_id`. Paste it into `wrangler.toml` in place of `PASTE_YOUR_DATABASE_ID_HERE`. The R2 bucket stores the cover photo and wallpaper; its binding is already in `wrangler.toml`.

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
It prints your app's address, like `https://x-ai-post-generator.<your-subdomain>.workers.dev`. If you open it now, you'll see "Login is not set up yet". That's expected: the app stays locked until step 9.

### 9. Turn on the login (Cloudflare Access, free)
1. In the Cloudflare dashboard, open **Zero Trust**. The first time, it asks you to pick a **team name** and a plan: choose the **Free** plan. Your team domain is `<team-name>.cloudflareaccess.com`.
2. Go to **Access → Applications → Add an application → Self-hosted**.
3. Application domain: your app's address from step 8 (`x-ai-post-generator.<your-subdomain>.workers.dev`).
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

Then open **☰ → Persona** and replace the starter samples with your real tweets, and add hashtags if you like. Better samples give better drafts.

### 11. Keep your own copy private
Once you fill in `wrangler.toml` (email, Access IDs, database ID), keep your copy in a **private** repository. `.gitignore` keeps `seed.sql` (your samples), `.dev.vars`, any `.env` file, `.wrangler/` and `node_modules` out of git. Your API keys are Cloudflare secrets and are never in the code.

Pushing to GitHub doesn't update the live app: run `npm run deploy` for that.

---

## Daily use

| You want to… | Do this |
|---|---|
| Post a draft | Queue → **X** → press Post in X |
| Fix a draft first | **Edit** → Save → **X** |
| Skip a draft | **Reject** (can be restored from "Blocked & rejected") |
| Opened in X but didn't post | Posted → **Move back to queue** (before midnight) |
| Go to another page | Tap the page name or **☰** on the right, under the cover photo → **Queue**, **Write**, **Posted**, **Blocked & rejected**, **Persona** or **Activity** |
| Get a draft right now | Queue → **+ Draft** → **+ Normal** or **+ Spicy** |
| Close the menu without changing page | Tap **✕** or an empty spot, or press Esc |
| Write your own tweet | ☰ → **Write** → post now or save to the queue (shows as **USER**) |
| Delete one blocked or rejected draft | Blocked & rejected → **Delete** |
| Empty the blocked and rejected list | Blocked & rejected → **Clear list** → confirm |
| Steer the AI's themes | Persona → topics and hashtags (normal and spicy) → **Save persona** |
| Add a sample tweet | Persona → **+ Add tweet** → write it → **Save** (up to 30 per list, repeats are removed) |
| Remove a sample tweet | Persona → **×** next to it (saved straight away) |
| Add hashtags | Persona → type or paste them, with or without #, then a space → **Save persona** |
| Set a header banner | Persona → **Cover photo** → choose an image → drag to position → **Crop & save** |
| Set a page background | Persona → **Wallpaper** → choose an image → drag to position → **Crop & save** |
| Remove either image | Persona → **Remove** → **Save persona** |
| Stop everything | Tap the **Live** switch → confirm → it turns red: **Pause** |
| Change the mix | Persona → slider (0–100% spicy) → **Save persona** |
| See what happened | ☰ → **Activity** (every run, pause, midnight clear and error) |

**Describing yourself in Persona:**

| Box | What to write |
|---|---|
| About you | **Who you are:** your work, interests and background |
| Voice & tone | **How you write:** style, mood, and habits to use or avoid |
| Topics | **What you tweet about** (normal tweets only) |

*Voice & tone* goes to the AI with every draft, normal and spicy. Be specific, and make sure it fits your sample tweets, because the AI copies their style too. For example: "Dry and witty, like talking to a friend. Short sentences, simple words. No emojis, no motivational quotes."

**Images:** files can be up to 10 MB. The cover is saved at 800×250 px. The wallpaper fills the space below the menu bar and is saved up to 1080 px wide. On a computer the app is a phone-shaped column in the middle of the window, so the same picture fits both. You get a warning if the original is small enough to look blurry. **Crop & save** stores the image straight away and deletes every older file of that type. **Remove** only hides the image: its file is deleted at your next upload.

**What gets deleted, and when:**

| | Deleted |
|---|---|
| AI drafts in the queue | At midnight IST |
| Everything in Posted (AI and USER) | At midnight IST |
| Your USER tweets in the queue | Never automatically |
| Blocked and rejected drafts | After 30 days, or when you delete them |
| Activity log | After 14 days |
| Cover photo and wallpaper | When you upload a replacement |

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
- After any change to `wrangler.toml` or the code: `npm run deploy`.

## Troubleshooting

Check **☰ → Activity** first.

| Message | Fix |
|---|---|
| `Groq 429` | Groq's free rate limit was hit. It retries at the next slot. |
| `OpenRouter 402` | Out of credit: top up on OpenRouter. |
| `… is not set` | Run `npx wrangler secret put …` for that key (step 7). |
| "Login is not set up yet" | Finish step 9 and deploy again. |
| "This account is not allowed" | `ALLOWED_EMAIL` doesn't match the email you logged in with. |
| "Upload failed — try again" | Check that the `x-agent-assets` bucket exists (step 5) and that `wrangler.toml` has the `IMAGES` binding. |
| The page is stuck zoomed in on a computer | Press **Ctrl+0** (⌘+0 on a Mac). Other zoom shortcuts are blocked, but the browser's own zoom menu works. |
| A spicy model stops working | OpenRouter retires models sometimes. Pick another in `SPICY_MODEL`. |

Live server logs: `npm run logs`.

## Security notes

- **Access token checked in the app:** every request's Access token is verified in code (signature, audience, issuer, expiry, email). The app fails closed.
- **Protected address:** preview URLs are off, so there is no second address that skips Access.
- **Request protection:** state-changing requests must be same-origin, and must be JSON apart from image uploads (CSRF guard). Pages carry a strict Content-Security-Policy, and drafts are always displayed as text, never as HTML.
- **Images:** the storage bucket is only read through the app, so your cover and wallpaper sit behind the same login.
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
| `src/index.js` | Routes, API, image storage, master pause, 30-minute timer, midnight clear |
| `src/ai.js` | Prompts, calls to Groq / OpenRouter, text clean-up |
| `src/safety.js` | Safety filter |
| `src/auth.js` | Cloudflare Access token check |
| `src/ui.js` | Loads the dashboard files for the server |
| `src/ui/index.html` | Dashboard page and all its styles |
| `src/ui/app.client.js` | Dashboard script, runs in the browser |
| `schema.sql` | Database tables |
| `seed.example.sql` | Starter persona and samples. Copy to `seed.sql` (not pushed to GitHub) |
| `wrangler.toml` | Cloudflare settings (Workers, D1, R2, crons) |

## Time zone

The schedule is set for India Standard Time (`TIMEZONE_OFFSET_MIN = "330"`). For another time zone, change `TIMEZONE_OFFSET_MIN` (minutes ahead of UTC) and shift the `crons` line in `wrangler.toml` so it covers your active hours and your local midnight.

## License

MIT. See [LICENSE](LICENSE).
