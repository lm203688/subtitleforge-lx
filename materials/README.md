# SubtitleForgeLy
> Local-first video subtitle editor
Generate and edit subtitles for your videos, entirely in your browser. SubtitleForgeLy turns the audio track of a video into editable subtitles with timecodes, then lets you export SRT/VTT or burn them into the video. Local-first: the audio never leaves your device, the speech recogniser runs in your browser, and the app works offline. No servers, no accounts, no telemetry. Pro is a one-time $49.
## Features
- Import a video by dragging it in or choosing a file — the audio is decoded locally, never uploaded
- Generate subtitles with timecodes using a local speech recogniser (Whisper via WebAssembly) with a clear download and progress indicator
- Edit cues on a timeline: change text, adjust start/end times, split and merge cues
- Style subtitles with font, size, colour, outline, and position presets
- Export SRT or VTT subtitle files with correct millisecond timecodes
- Burn subtitles into the video as a new WebM/MP4 file (Pro)
- Five or more subtitle style packs (Pro)
- Unlimited recognition length and unlimited exports (Pro)
- All data and processing stay on your device (IndexedDB, offline first)
- Installable PWA (Windows, macOS, Linux, Android, iOS browsers)
## Privacy
All data stays on your device. No servers, no accounts, no telemetry. The video and audio never leave your device.
## Pricing
- **Free**: Import a video, generate subtitles up to 3 minutes per run, edit cues, style them, and export up to 60 seconds of SRT/VTT
- Free includes 3-minute per-run recognition and 60-second export.
- **Pro**: Unlimited recognition length, unlimited subtitle export, burn subtitles into the video, and five or more style packs — $49.
## Install
- **PWA**: deploy to any static host and install from the browser.
- **Microsoft Store**: packaged via PWABuilder (MSIX).
## License
MIT.
