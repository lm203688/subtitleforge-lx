# SubtitleForgeLy

A local-first video subtitle editor PWA. Import a video, generate editable subtitles with timecodes from its audio track using a local Whisper recogniser (WebAssembly), edit the cues on a timeline, style them, and export SRT/VTT or burn them into the video.

Everything runs in your browser. The video and audio never leave your device. No servers, no accounts, no telemetry.

- **Free**: import a video, generate subtitles up to 3 minutes per run, edit cues, style them, export up to 60 seconds of SRT/VTT.
- **Pro ($49 once)**: unlimited recognition and export, burn subtitles into the video, five or more style packs.

## Recogniser

SubtitleForgeLy runs [Whisper](https://github.com/openai/whisper) via [transformers.js](https://github.com/huggingface/transformers.js) (WebAssembly) in your browser. The library loads from a CDN; the model downloads once from a public model repository and is then cached on your device, so the app works offline after the first download.

The default model is Tiny (fastest, ~39 MB). Base (~74 MB) is a balanced option and Small (~244 MB) gives better accuracy. Recognition accuracy varies with audio quality, accents, and background noise — it is not a guarantee of 100% accuracy.

## Limits and licensing

- Recognition is capped at 3 minutes per run and subtitle export at 60 seconds on the free tier.
- Pro is a one-time payment through Paddle. The license key is verified by our license service (a Cloudflare Worker). The `buyoutLink` placeholder in `app-config.json` is filled in with the real Paddle checkout URL once the product price ID is created.

## Run locally

Serve the folder with any static server (e.g. `npx serve .`) and open `index.html`. No build step is required.
