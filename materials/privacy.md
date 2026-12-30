# SubtitleForgeLy — Privacy Policy
All data you enter is stored locally on your device. We do not run servers, do not create accounts, and do not collect telemetry.
Your video and audio are processed on your device and never uploaded. Exported files leave your device only when you choose to download them.

## Payments and license checks
Pro is purchased through our payment provider (Paddle), which processes the payment under its own terms and privacy policy. To unlock Pro you paste a license key, which is sent to our license verification service (a Cloudflare Worker) so it can confirm the code is valid and which plan it covers. We do not store your key beyond that verification.

## Speech recognition model
The speech recogniser library loads from a CDN, and the Whisper model downloads once from a public model repository, then is cached on your device by the recogniser library. The audio you feed to the recogniser is processed in your browser; we do not receive it. The download size depends on the model you choose.
