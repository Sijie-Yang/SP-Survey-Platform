# Status page and outage email

`GET /api/health` (public, no login) checks the live platform and answers:

- **200** `{"status":"ok", ...}` when everything works;
- **503** `{"status":"down"|"slow", ...}` when any part is broken or too slow.

| Part | What is checked | Not ok when |
|---|---|---|
| `database` | one tiny Supabase read (service role) | error, or slower than 3 s |
| `storage` | R2 bucket lists one object | error, or slower than 3 s |
| `queue` | `AGENT_QUEUE` binding exists; no Assistant run has waited in `queued` for over 10 min (looks back 2 h) | binding missing, or a run is stuck |
| `freeModel` | one tiny call ("Reply with OK.") to the first shared free-model route on the key owner's key | the call fails or takes over 20 s; `not_configured` (no free model set) is not an outage |

Cost and safety: the whole answer is reused for 60 s, the free-model call for
30 min (per Cloudflare data centre), so a monitor every 3–5 min costs almost
nothing. The answer holds only status, milliseconds and short codes
(`error`, `timeout`, `not_configured`, `runs_waiting_over_10_min`): no keys,
user data or error text. Code: `worker-lib/health.mjs`.

## Outside monitor

A free Better Stack Uptime monitor calls `https://sp-survey.org/api/health`
every 3 minutes and emails the admin when it does not answer 200 (alert type
"URL becomes unavailable"). Its public status page can live at
`status.sp-survey.org` (Cloudflare DNS: CNAME `status` → `statuspage.betteruptime.com`,
proxy off / DNS only).

## One row per part

`/api/health?part=database|storage|queue|model` answers 200/503 for that part
only (same cached check). Make one Better Stack monitor per part plus the
whole-site one, and add them all to the status page: each shows its own
green/red history row. A `model` with no free model configured counts as ok.
