# The public TeachAID demo

`node dist/classroom/main.js --public-demo` serves one web address where every visitor gets their own copy of the demo school, with no sign-up.

- **Private copies.** A visitor's copy is made when they first sign in and deleted after a day, or when they press Start over. Nobody sees anyone else's. Idle copies are closed to save memory and open again when the visitor returns. A restart clears them all.
- **Two devices.** "Open on another device" gives a link that joins the same copy. Anyone with that link shares it.
- **Free real AI.** `freeAi.ts` spreads calls over Groq's free models, 40 replies per visitor. When the free requests run out, the tutor answers with its built-in replies. Marking and nightly checks always use the built-in rules, to save requests for chats. Each question to the tutor is two requests: a check for cheating, and the reply.
- **Feedback and counts.** Saved to a small Supabase database through two functions that need the owner's code. Read them at `/demo-results`. Only feedback, page names and totals are sent there, never what someone does in their school.
- **Switched off for visitors:** saving AI keys, Stripe payments and downloading class lists from a link.
- Search engines are asked not to list the site. Anyone with the address can open it.

## Settings

| Variable | What for |
| --- | --- |
| `GROQ_API_KEY` | The real AI. Without it the built-in tutor is used |
| `DEMO_AI_BASE_URL`, `DEMO_AI_MODEL`, `DEMO_AI_KEY` | Optional backup: any OpenAI-compatible service, used when Groq's models are used up |
| `DEMO_OWNER_CODE` | Opens `/demo-results`. At least 12 characters |
| `DEMO_STORE_URL`, `DEMO_STORE_KEY` | The Supabase project's address and publishable key |
| `DEMO_DIR` | Where copies are kept. Defaults to the temporary folder |

[Deploy it](https://render.com/deploy?repo=https://github.com/noahp179/Ai-App/tree/claude/project-thread-dyylb3): `render.yaml` sets it up on Render’s free plan and asks for the Groq key and the owner code. That plan sleeps after 15 minutes without visitors and takes about a minute to wake, so something should open `/healthz` every 10 minutes.

## Results database

The owner's code is stored only as a SHA-256 hash, in `demo_private.owner`. The functions are `demo_log` and `demo_report`; the tables sit in a schema the public API can't reach.

## Before real students

This is for made-up data only. Real students need the security and privacy work first.
Gemini isn't used because Google's API terms don't allow apps that people under 18 are likely to use.
