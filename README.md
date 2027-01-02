# Seeds-Bank

This app serves breeders who want to screen, document and develop new breeds.

Stack: React (Create React App, Material UI) in `client/`, .NET 10 ASP.NET Core API with EF Core in `server/`, and
Postgres.

## Run locally

Requirements: .NET 10 SDK, Node, Docker (Docker Desktop, OrbStack or Colima).

```sh
docker compose up -d
cd server && dotnet run
cd client && npm install && npm start
```

`docker compose up -d` starts Postgres, an S3-compatible store (SeaweedFS) and Mailpit, as the `seeds-bank` project
(containers `seeds-bank-postgres-1`, `seeds-bank-storage-1`, `seeds-bank-mail-1`). Their credentials are local-only
and live in `docker-compose.yml` and `dev/seaweedfs-s3.json`. Host ports are offset so this stack can run next to
manageit's:

| Service | Address |
|---|---|
| Postgres | `localhost:5433` |
| S3 (SeaweedFS) | `localhost:9100` |
| SMTP (Mailpit) | `localhost:1026` |
| Mailpit inbox | http://localhost:8026 |

The API listens on http://localhost:8080 and the React dev server on http://localhost:3000 forwards `/api` to it.

In Development the API reads `server/appsettings.Development.json`: the compose Postgres, SeaweedFS and Mailpit, a
dev-only `Jwt:Key`, `Database:MigrateOnStartup=true` (the schema is created on the first run) and
`Storage:CreateBucketIfMissing=true` (the `seeds-bank` bucket is created on the first run). `docker compose down -v`
wipes the data.

Gallery images are stored in the bucket, which is private: the API hands the page a signed link per image, valid for an
hour. Emails the app sends locally land in Mailpit at http://localhost:8026; nothing is really sent.

To try the production image locally against the compose services:

```sh
docker build -t seeds-bank .
docker run --rm -p 127.0.0.1:8090:8080 -e ASPNETCORE_ENVIRONMENT=Development \
  -e 'ConnectionStrings__Default=Host=host.docker.internal;Port=5433;Database=seeds_bank;Username=seeds_bank;Password=seeds_bank_dev' \
  -e Storage__ServiceUrl=http://host.docker.internal:9100 -e Email__Host=host.docker.internal seeds-bank
```

Then open http://localhost:8090. (Gallery links point at `host.docker.internal:9100` in this setup, so images only load
where that name resolves.)

### Tests

```sh
cd server && dotnet test Server.slnx
```

The Postgres integration tests need a database. Without `TEST_POSTGRES` they are skipped (and fail when `CI=true`):

```sh
export TEST_POSTGRES="Host=localhost;Port=5433;Database=seeds_bank;Username=seeds_bank;Password=seeds_bank_dev"
cd server && dotnet test Server.slnx
```

Each test creates and drops its own database on that server.

## AI (optional)

AI photo analysis is off by default; the app works the same without it. It runs a self-hosted vision model
(Ollama, `qwen3-vl:4b-instruct`, never a "thinking" variant) behind `IAiVisionClient`. Settings are the `Ai` section
(`server/Services/Ai/AiOptions.cs`); a bad value stops the app at startup.

```sh
docker compose --profile ai up -d ollama                  # Ollama on 127.0.0.1:11435
docker compose --profile ai --profile ai-pull run --rm ollama-pull   # one time, about 3 GB
cd server
dotnet user-secrets set "Ai:Enabled" "true"
dotnet user-secrets set "Ai:BaseUrl" "http://localhost:11435"
```

A native Ollama on the host works the same way with `Ai:BaseUrl=http://localhost:11434`. Keep its default bind
(127.0.0.1): never start it with `OLLAMA_HOST=0.0.0.0`. For UI work without a model use `Ai:Enabled=true` and
`Ai:Provider=fake` (Development only; enabling it in any other environment refuses to start). The model
needs about 8 GB of free RAM; on a CPU one plant takes 1-2 minutes. `GET /api/ai/status` tells a signed-in user
whether AI is available.

Population runs (all under `api/projects/{userId}/{projectId}`, signed in as the owner, online only, AI on and consent
given):

- `POST populations/{id}/ai/proposals` queues a proposal run: up to `Ai:ProposeSampleSize` plants with photos (spread
  over the tag order, the same every time) are described one by one, then one text-only call drafts the traits that vary.
  `GET populations/{id}/ai/runs/latest` finds the newest run; `GET ai/runs/{runId}` carries `proposal` only while the
  run is `awaiting_approval`.
- `POST ai/runs/{runId}/approve` turns the (edited) draft into normal traits ("AI can suggest" on, leaf and whole-plant
  traits marked less reliable by the server) and queues a score run over the population, in one transaction. A second
  approval is `409 not_awaiting_approval`; a name that is taken is `409 name_taken` and nothing is created.
- `POST populations/{id}/ai/scoring` scores the population again (or the next generation) with AI traits that exist.
- A population with more plants that have photos than `Ai:MaxQueuedPlantsPerUser` (150) is scored in batches. The run
  covers every plant, but only as many wait in the queue at once as the user's queue (and `Ai:MaxQueuedPlants`) has
  room for; the rest are "held" (`waiting` in the run's progress). Each worker step moves held plants into the queue,
  in tag order, as earlier plants finish. Held plants count against no queue cap and are never picked by the worker.
  A second population approved while the first still has held plants goes in line behind it. The daily plant cap, the
  failure budget and the consent check apply as before; cancelling or switching AI off cancels held plants too.
- `GET populations/{id}/groups?traitIds=1,2` groups the population's plants by the chosen AI traits (default: the AI
  traits not marked less reliable; at most 6; read only, no consent or AI needed). A plant's value is its newest
  confirmed value, else the newest AI suggestion not yet confirmed; a plant missing any chosen trait goes to `unsure`.
  At most 200 groups (the smallest merge into `other`). Summaries carry counts, up to 8 preview photo ids and decision
  counts, never the AI's confidence or reason. `GET populations/{id}/groups/plants?traitIds=..&key=..&page=&pageSize=`
  lists one group's plants (`key` from the summary, `unsure` or `other`; page size at most 100) and shows the
  confidence and reason of unconfirmed values. Pick plants with the existing `POST populations/{id}/decisions/bulk`.
  The ranking still counts confirmed values only.
- Switching AI off (withdrawing consent) cancels waiting drafts and clears what the model said about plants. A failed
  proposal run keeps those descriptions for 24 hours (for "try again"), then the worker deletes them. Starting a new
  proposal for a population cancels its older drafts.
- Every plant is one model call with up to 5 photos, so a run takes hours on a CPU (about 7 minutes a plant measured on
  an Intel Mac). Runs go on in the background; `estimatedMinutes` on the run is the plants left times the recent average.

Security rules:

- **Ollama has no login.** Never publish port 11434 (or 11435) to the network. Compose binds it to `127.0.0.1`, and a
  test fails if that changes.
- For Ollama on a separate machine use a private network or VPN, or a reverse proxy with authentication and TLS, and
  a firewall rule so only the API host can reach it. Never expose `/api/pull` or `/api/delete`.
- Plain `http` is accepted only for loopback (`localhost`, `127.0.0.1`, `::1`) and the compose service name
  `ollama`. Every other host needs `https`; there is no switch to allow insecure http.
- `Ai:PrivateHosts` is only a statement that a host is your own server: it lets the privacy notice say "our own AI on
  our own server" (consent version 1). It never allows http. Any other host (including a private IP or a short name)
  raises the required consent version to 2, so every user is asked again.
- Consent is tied to where the model runs. Changing the AI host, port or provider, editing `Ai:PrivateHosts`, or
  changing the optional `Ai:ConsentNoticeId` asks every breeder to agree again (their old agreement stops counting).
  Set `Ai:ConsentNoticeId` to any short text (letters, digits, `. _ : -`) when the privacy notice changes in a way the
  host cannot show. With `Ai:Enabled=false` no stored agreement counts.
- Set a proxy token with the `Ai__ApiKey` environment variable or user secrets, never in a file in the repo. It is
  only sent over https or to loopback.
- The server only ever calls `/api/chat` and `/api/tags` on that one host and follows no redirects.

## Deploy (free tier)

One `Dockerfile` builds the React app and the API into a single image: .NET serves the API under `/api` and the app
from the same origin. Hosting is the same as manageit's: Render (Docker), Neon (Postgres), Cloudflare R2 (storage) and
Resend (email). Build the `Dockerfile` on Render (or any container host) and set these environment variables (`__`
stands for `:`):

| Variable | Example |
|---|---|
| `ConnectionStrings__Default` | Neon Postgres connection string (see [Neon](#neon)) |
| `Database__MigrateOnStartup` | `true` to apply migrations when the API starts |
| `Jwt__Key` | `openssl rand -base64 48`, as a secret. The API won't start without it, with fewer than 32 bytes, or with the development key from `appsettings.Development.json`. |
| `ForwardedHeaders__Enabled` | `true` behind Render's proxy (needed for HTTPS redirects, HSTS and per-IP rate limits). **Required outside Development.** |
| `AllowedHosts` | the app's host name, e.g. `seeds-bank.onrender.com`. **Required outside Development** (`*` is refused unless `Hosting__AllowAnyHost=true`). |
| `Storage__ServiceUrl` | `https://<account-id>.r2.cloudflarestorage.com` (https is required outside Development) |
| `Storage__Bucket` | `seeds-bank`: create it once in R2, as a **private** bucket |
| `Storage__AccessKey` / `Storage__SecretKey` | an R2 API token with Object Read & Write on that bucket, as secrets |
| `Storage__Region` | `auto` |
| `Storage__PublicOrigin` | same as `Storage__ServiceUrl` (added to the Content-Security-Policy so gallery images load) |
| `Email__Host` / `Email__Port` | `smtp.resend.com` / `587` (Resend free plan: 100 emails a day, 3,000 a month) |
| `Email__User` | `resend` |
| `Email__Password` | a Resend API key with "Sending access", as a secret |
| `Email__From` | an address on your domain verified in Resend, e.g. `noreply@your-domain.com` |
| `Email__AppUrl` | the address people open the app at, e.g. `https://seeds-bank.onrender.com` (only scheme, host and port). Used for the link in emails; without it the "Email me when it is ready" email is not sent. |
| `PORT` | `8080` (tells Render the port the image listens on) |

The health check is `GET /api/health`. Without `Email__Host` the app runs but sends no email. The one
email it sends today is "Email me when it is ready" for AI runs: at most one per run, to the account's own address,
with fixed text.

If you turn AI on (`Ai__Enabled=true`), three things to know:

- The AI start rate limit (10 starts a minute per user) is kept in memory, **per instance**. With more than one API
  instance each has its own count. The daily plant cap and the queue size are in the database and are shared.
- The single AI worker holds a Postgres **session** advisory lock so that only one instance processes the queue. A
  transaction-mode pooler (PgBouncer in transaction mode, Neon's pooled `-pooler` host) hands out a different
  connection per transaction and breaks that lock: two instances could then work at once. Point the API at a direct
  (non-pooled) connection, or run a single API instance.
- Backlog: `ai_usage_events` (one small row per model call, no content) is append-only so the daily cap cannot be
  reset. Nothing purges it yet; when a maintenance job exists, delete rows older than 30 to 90 days (the cap only
  reads today's rows).
- `appsettings.json` keeps the `System.Net.Http.HttpClient` log category at `Warning`, so the model calls are not
  logged one by one. Keep it that way in any production override.

After the first deploy, sign in from two different networks to check that the per-IP rate limits see the real client IP
(`ForwardedHeaders__Enabled`), not the proxy's.

To send real email from your machine instead of Mailpit, keep the Resend API key in .NET user secrets (stored in your
home folder, never in the repo), and run `dotnet user-secrets clear` in `server/` to go back to Mailpit:

```sh
cd server
dotnet user-secrets set "Email:Host" "smtp.resend.com"
dotnet user-secrets set "Email:Port" "587"
dotnet user-secrets set "Email:UseStartTls" "true"
dotnet user-secrets set "Email:User" "resend"
dotnet user-secrets set "Email:From" "noreply@your-domain.com"
dotnet user-secrets set "Email:Password" "<Resend API key>"
```

### Neon

Use the Neon connection string in Npgsql format, for example:

```
Host=<endpoint>.neon.tech;Database=<db>;Username=<user>;Password=<password>;SSL Mode=Require;Timeout=30
```

Use the **direct** (non-pooler) endpoint, not the `-pooler` host: EF Core takes a session advisory lock while it
migrates, which a transaction-mode pooler does not support. `Timeout=30` leaves room for a suspended compute to wake up.
The schema uses the `citext` extension; the first migration creates it.
