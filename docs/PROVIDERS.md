# AI providers: what is really free (checked 9 Dec 2026)

Prices, free tiers and models change often. Each adapter lives in `server/src/providers/adapters/` and can be replaced without touching the rest of the app. Re-check the linked pages before relying on a free tier.

## How the app decides

- **Free**: runs locally, or an anonymous free endpoint that cannot bill you.
- **Free allowance**: an account with a free quota. Counted as free **only** if you mark the plan as "free" (the provider stops at the limit). Otherwise it is treated as paid.
- **Paid**: always billed.

Free-only mode (default ON) blocks everything that is not free on the server. With it off, paid requests need an approval covering the estimated cost. Automatic choices and one-click never use paid providers. Quotas are shown only where the provider lets the app read them; otherwise the app says "Quota not verified — check provider account."

## Images

| Provider | API | Free offer | Limits | Commercial use | Auth |
|---|---|---|---|---|---|
| Cloudflare Workers AI, FLUX.1 schnell | Yes, REST | 10,000 neurons/day on every account, reset 00:00 UTC. On Workers Free, requests fail above it; on Workers Paid the overage is $0.011 / 1,000 neurons ([pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)) | FLUX.1 schnell ≈ 58 neurons per 1024² image (4.8/tile + 9.6/step) → ≈170 images/day. Output 1024×1024 (cropped to 9:16) | Model terms: bfl.ai | Account ID + API token |
| Pollinations (classic endpoint) | Yes, anonymous | Free, no key ([docs](https://github.com/pollinations/pollinations/blob/master/APIDOCS.md)) | One request at a time, ≥45 s apart; 402 over the limit (pay-per-request via crypto wallet, never used by this app); may add a logo | Not clearly stated: check pollinations.ai terms | None |
| Pollinations (gen.pollinations.ai) | Yes | Spends pollen: free from quests or paid top-ups | Per pollen balance (readable via API) | Check terms | sk_ key |
| Hugging Face Inference Providers | Yes | Free accounts: small monthly credit, listed as $0.10 "subject to change" ([pricing](https://huggingface.co/docs/inference-providers/pricing)) | A handful of images/month; PRO accounts bill pay-as-you-go | Per model licence (FLUX.1 schnell: Apache-2.0) | HF token |
| Local Stable Diffusion (AUTOMATIC1111 / Forge `--api`) | Yes, on your PC | Free | Your hardware (NVIDIA ~8 GB VRAM for SDXL) | Per checkpoint licence | None |
| OpenAI (gpt-image-2 and later) | Yes | None (paid) | Per your account | Allowed | API key |

Not used: Cloudflare `stable-diffusion-xl-lightning` and `melotts` were marked deprecated on 20 Nov 2026.

## Video

| Provider | Official API | Free website use | Free API | Length | Watermark | Commercial |
|---|---|---|---|---|---|---|
| Google Veo 3.1 (Gemini API) | Yes, paid tier only. Free tier lists Veo as "Not available" | Gemini app / Flow, limited by account | No | 4, 6, 8 s | SynthID (+ visible in apps) | Google terms |
| Kling AI | Yes, prepaid packages | Free daily credits on the website (varies) | No | 5 / 10 s | Free tier watermarked | Paid plans |
| Hailuo / MiniMax | Yes, paid | Limited free credits on the website | No | 6 / 10 s | Possible | Check terms |
| PixVerse | Yes, paid | Small daily allowance | No | 5 / 8 s | Free tier watermarked | Paid plans |
| Runway | Yes, credits | One-time trial credits | No | 5 / 10 s | Free tier watermarked | Paid plans |

No legitimate provider offers a free video API, so the app integrates Veo (paid, with approval) and gives every other site a manual workflow: copy prompts, download the scene image, open the site, upload the clip, attached to the scene. It never automates these websites, bypasses CAPTCHAs or uses unofficial APIs. When no clip is added, the scene is an FFmpeg-animated still (free).

## Voice

| Provider | Free offer | Notes |
|---|---|---|
| Piper (local) | Free, open source | Hindi voices hi_IN-rohan / pratham / priyamvada; English many. Clear but less expressive than ElevenLabs. No word timestamps (timing via alignment). Each voice has its own dataset licence. `scripts/install-piper.sh` installs one Hindi and one English voice. |
| ElevenLabs | Free plan: small monthly allowance; non-commercial, attribution required | Best quality; returns exact character timestamps. Paid plans allow commercial use and can bill overage. Quota read live from your account. |
| Browser speech synthesis | — | Not used: browsers can't save it as an audio file for export. |
| Kokoro | — | Not integrated: its JavaScript package does not reliably support Hindi yet. |

## Script analysis

Rule-based (offline, always available) → Cloudflare Llama 3.3 70B with JSON mode (free allowance) → OpenAI (paid). Whichever runs, the narration is never rewritten: the model only returns scene boundaries as sentence numbers plus visual metadata.

## Timing / alignment

ElevenLabs timestamps (exact) → ElevenLabs forced alignment (free allowance) → Cloudflare Whisper large v3 turbo (free allowance) → offline estimate from text length and detected pauses (always available).
