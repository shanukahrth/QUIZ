# Online Qualifier + Live Quiz Platform

One system, one database, three parts:

| Part | Address | Who uses it |
|---|---|---|
| Admin dashboard | `/admin` | Organisers (login required; roles: viewer / admin / superadmin) |
| Registration portal and online exam | `/e/<link-name>` | Participants (phone or computer) |
| Physical big-screen quiz (unchanged) | `/index.html` (control panel) and `/display.html` (audience screen) | Presenter at the live event |

The original quiz still works on its own: you can also open `index.html` straight from the folder with no server.
The only change to it is a new **3 · Finalists** tab that brings the approved finalists into the live event.

## 1. Run it on your own computer (trial)

Requires Node.js 22.13 or newer.

```
cd quiz-platform
ADMIN_PASSWORD='a-long-password' npm start        # Windows PowerShell: $env:ADMIN_PASSWORD='a-long-password'; npm start
```
Open http://localhost:3000/admin. If you do not set `ADMIN_PASSWORD`, a random one is printed once in the console on first start.
Data is stored in `./data/quiz.db` (SQLite). Back this file up.

## 2. Put it online (production)

You need a host that runs Node 22+ (or Docker), HTTPS, and a database that survives restarts.

### Option A — Render / Railway / Fly (Docker or Node) + hosted PostgreSQL (recommended)
1. Create a PostgreSQL database (Supabase, Neon, Render PostgreSQL, Railway PostgreSQL all work). Copy its connection string.
2. Create a web service from this folder (use the included `Dockerfile`, or Node with build command `npm install` and start command `npm start`).
3. Set environment variables:
   - `DATABASE_URL` = your PostgreSQL connection string
   - `ADMIN_USERNAME`, `ADMIN_PASSWORD` = first administrator (used only on first start)
   - `TRUST_PROXY=1`
4. Deploy. Tables are created automatically on first start. Check `https://your-domain/healthz` returns `{"ok":true,"db":"postgres",...}`.

### Option B — A single VPS with SQLite
1. Install Node 22, copy the folder, run `npm start` under `pm2` or systemd with `DATA_DIR=/var/lib/quiz`.
2. Put nginx or Caddy in front for HTTPS and set `TRUST_PROXY=1`.
3. Back up `quiz.db` regularly (copy it while the app is stopped, or use SQLite's `.backup`).
SQLite is fine for hundreds of participants on one server. Use PostgreSQL for managed backups or more than one server.

### Docker
```
docker build -t quiz .
docker run -p 3000:3000 -v quizdata:/data -e ADMIN_PASSWORD='a-long-password' quiz
```

All settings are listed in `.env.example`.

## 3. Administrator login
- Sign in at `/admin` with the first administrator above, then use **Change password** in the sidebar.
- More administrators: **Users & roles** (superadmin only). *viewer* = read-only, *admin* = run exams, *superadmin* = also manage users.
- Forgot the password: `node server/create-admin.js <username> <new-password>` (run on the server with the same environment variables).
- Sign-in is rate-limited (10 tries per 15 minutes per user and IP) and passwords are stored hashed.

## 4. Running a qualifier, step by step
1. **Competitions / Exams, then New examination.** Set the name, introduction, registration and exam windows (optional), duration (default 20 min), questions per participant (default 40), randomisation and the number of finalists (default 10).
2. **Question bank.** Upload the Excel/CSV (columns: Round, Question Number, Question, Option A–D, Correct Answer; use the template button). Fix any errors in the preview, publish, tick the questions and **Assign selected to exam**. The pool can be larger than the questions per participant; each participant then gets a random selection.
3. **Dashboard, then Activate registration.**
4. **Share the registration link** (Dashboard, Copy link): `https://your-domain/e/<link-name>`. Put it in emails, WhatsApp, posters or a QR code. Participants register with name, mobile number and organisation (email is optional) and go straight to the exam page. On exam day they open the same link, choose **Sign in** and type only their **mobile number**.
5. At the exam time, press **Start examination now** (or let the scheduled start open it). Watch **Live activity**. Answers are saved to the server on every click; the timer is held by the server and the exam submits itself at zero.
6. **Close examination** when done (any attempt still running is submitted automatically). Open **Leaderboard**, press *Generate rankings*, filter, and **Export results to Excel**.
7. **Top 10 finalists:** review, replace anyone who withdraws with a reserve, **Approve**, optionally **Auto-assign teams**, **Export**, and **Transfer to physical quiz**.
8. At the live event, open `/index.html` on the same server in the browser where you are signed in to the admin, go to **3 · Finalists**, and click **Load from server**. Without a server connection, use **Import file** with the downloaded finalists `.json` or `.xlsx`. The roster can be printed.

Results are **hidden from participants** until you tick *Publish results publicly* on the examination.

## 5. Scoring and ranking
One mark per correct answer (configurable). Rank = highest score first; ties are broken by the shortest time taken, then the earliest submission. Score always outranks speed. Everything is calculated on the server; correct answers are never sent to the browser.

## 6. Security and honesty notes
- Scoring, timing and validation are server-side. Duplicate registrations (same mobile number) and second attempts are blocked by the database.
- Every start, submission, sign-in, session take-over, connection interruption, tab switch, offline period and copy/paste attempt is recorded in the **Audit log**, and the Live page shows them per participant.
- **This does not make cheating impossible.** An unsupervised online exam cannot guarantee that the person at the keyboard is the registered participant or that no other device is being used. The audit trail gives you evidence to review, and the finalist round in the physical hall is your final check.
- The system does not send email or SMS. Participants sign in with their mobile number only (no ID, PIN or NIC), so anyone who knows a registered number could sign in as that person. A new sign-in signs the earlier one out, and every take-over is recorded in the audit log. A participant ID is still generated and used in the leaderboard and finalist lists.
- Only single-answer, four-option questions are supported. Live pages refresh by polling every few seconds.
- The rate limiter keeps its counters in memory and is designed for a single server instance.

## 7. Tests included
`node tests/api-test.js http://localhost:3000 '<admin password>'` runs 59 checks against a running server (registration, duplicate prevention, 60 simultaneous participants, timer, autosave, refresh/reconnect, auto-submit, scoring, ranking, finalists, answer confidentiality). It creates test competitions, so run it against a trial database, not your production one.

## 8. Deploying from GitHub
1. Keep this repository **private**.
2. Create a PostgreSQL database (Supabase / Neon / Render) and copy its connection string.
3. On Render or Railway choose "New web service from GitHub repo". It will use the `Dockerfile`.
4. Set `DATABASE_URL`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `TRUST_PROXY=1`.
5. Open `https://<your-app>/healthz`, then `/admin`. Participant link: `/e/<link-name>`.
Never commit `.env` or the `data/` folder (already in `.gitignore`).
