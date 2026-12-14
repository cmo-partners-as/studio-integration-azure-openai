# Azure OpenAI chat with deployment routing and fallback

Chat completions on Azure OpenAI in Microsoft Foundry using the v1 API, with two things most examples leave out: routing (a cheap deployment for many small calls, a strong one for the few that matter) and fallback (if a deployment is rate limited or missing, the next one answers).

Part of the CMO Studio integrations catalog. MIT licensed, no dependencies, Node.js 22 or newer.

## When to use it

You pay for models with Azure credits, or need your data in an Azure region, and want one place in your code that picks the deployment and survives a 429.

## Setup

1. In Microsoft Foundry (Azure), create a resource and deploy a model. Note the deployment name.
2. Copy the endpoint and a key from the Azure portal: your resource > Keys and Endpoint.
3. Put the deployment names in `FOUNDRY_MODEL_FAST` and, if you have one, `FOUNDRY_MODEL_STRONG` and `FOUNDRY_FALLBACK_MODELS`.
4. Make an `ACCESS_TOKEN`: `openssl rand -base64 32`.

Copy `.env.example` to `.env` and fill it in (never commit `.env`). Node does not read `.env` by itself, so start it like this:

```bash
set -a; source .env; set +a
```

## Run locally

```bash
export FOUNDRY_ENDPOINT=...  FOUNDRY_API_KEY=...  FOUNDRY_MODEL_FAST=...  ACCESS_TOKEN=...
npm start                       # web page and API on http://localhost:8000
npm run chat -- "Say hello"     # same call from the command line
npm test                        # runs against a fake server, needs no key
```

Call the API:

```bash
curl -sS http://localhost:8000/api/chat \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H "Content-Type: application/json" \
  -d '{"prompt":"Say hello in one short sentence","tier":"strong"}'
```

`GET /health` answers `{"ok":true,...}` without a token and shows which model is configured. It never shows keys.

## How routing and fallback work

- Request `{"prompt":"...","tier":"strong"}` goes to `FOUNDRY_MODEL_STRONG`; no tier (or `"fast"`) goes to `FOUNDRY_MODEL_FAST`. In code: `chat(messages, { tier: 'strong' })`.
- If that deployment fails with a network error, timeout, 404 (deployment not found), 408, 429 or 5xx, the next deployment in `FOUNDRY_FALLBACK_MODELS` is tried. The answer lists what failed in `attempts` and which deployment answered in `model`.
- 400 and 401 are not retried: they mean the request or the key is wrong, and another deployment would fail the same way.
- A 400 that mentions `temperature` is retried once without it, because some newer models accept only the default. Set `LLM_TEMPERATURE` only if you need it.
- The call is `POST {endpoint}/openai/v1/chat/completions` with the `api-key` header and the deployment name in `model`. The v1 API needs no `api-version`. `max_completion_tokens` is used because reasoning models reject `max_tokens`.
- Why `FOUNDRY_*` and not `AZURE_*`: CMO Studio keeps `AZURE_*` names for itself, so a variable with that prefix would not reach your app.

## Deploy on CMO Studio

This is a web app with a `cmo-studio.json`, so it can be deployed from its repository with the Deploy button on the template page. Browse the gallery at https://studio.cmopartners.co/templates/ . Set the variables listed below in the project settings, then open the project address and test with the page or with curl.

## For AI agents

- Files to adapt: `llm.js` (the provider call, the only file that talks to the provider), `server.js` (token check, rate limit, body checks), `public/index.html` (test page). `chat.js` is the command line twin.
- Set these variables in CMO Studio with `request_env_values` (the person pastes the values, you never see or type them), then check with `list_env`: `FOUNDRY_ENDPOINT`, `FOUNDRY_API_KEY` (secret), `FOUNDRY_MODEL_FAST`, optional `FOUNDRY_MODEL_STRONG`, `FOUNDRY_FALLBACK_MODELS`, `ACCESS_TOKEN` (generated).
- `ACCESS_TOKEN` can be generated for the person at the deploy. Without it the API is closed on purpose.
- Pitfalls:
  - `model` is the deployment name you chose in Foundry, not the model family. A typo gives 404, which this code treats as a reason to try the next deployment: check `attempts` in the answer.
  - Never name a variable `AZURE_*` in CMO Studio; use `FOUNDRY_*`.
  - A 429 on a busy deployment can happen: add a second deployment to `FOUNDRY_FALLBACK_MODELS`.
  - Do not put the key in browser code. This service is the only place that holds it.
  - Keep `FOUNDRY_ENDPOINT` free of a trailing path; `/openai/v1` is added for you (and removed if you paste it).

## Docs this example is written from

- Azure OpenAI v1 API (base URL, no api-version, chat completions, api-key header): https://learn.microsoft.com/en-us/azure/ai-foundry/openai/api-version-lifecycle

## Credit

Built by CMO Partners. **Used in:** [NorTender](https://nortender.no/). Resource and deployment names here are placeholders.
