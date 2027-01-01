# H3 Video Studio

Web studio for composing, queuing, monitoring, and archiving **MiniMax H3** video generations across either a **Gradio / Kaggle (`run_h3.py`)** endpoint or **Pruna AI (`https://api.pruna.ai`)**.

## Features

- **Structured H3 Prompt Builder** (`src/lib/h3PromptBuilder.ts`): Auto-builds full MiniMax H3 prompts client-side (`subject_definitions`, `summary`, `retention_analysis`, `detailed_description`, `overall_soundscape`, `non_diegetic_music`) with frame anchors (`<Picture N>`), character tags (`<Subject N>`), voice bindings (`<Audio N>`), and verbatim dialogue tags (`<d>[Language] ...</d>`).
- **Dialogue Editor & Camera Shots**: Multi-speaker dialogue editor with a grouped **Delivery / expression** dropdown (6 vocal expressions, 20 speaking-associated physical actions, and custom input), a **Quick Dialogue Explode** textarea accepting multi-line or blank-line-separated `character / delivery / language / dialogtext` blocks (preserving spaced slashes, multi-comma custom delivery directions, and distinct character names even before reference images are attached), strict verbatim bounds to prevent unscripted speech, and 20 interactive cinematic **Camera Shots** pills that toggle inline camera direction pills inside **Scene and action** and render cleanly into the Final Prompt.
- **Actor References & Other References**: Dedicated Compose sections split **Actor References** (`Image + audio`, up to 3 actors paired with voice clips and the Character Library Quick Cast Bar) from **Other References** (`Image`, up to 6 images for costumes, sets, locations, and props, including batch URL loading and quick-add from saved References). Each reference slot includes a **Label** input that syncs `Who or what is in each reference (comma separated, optional)` and an **Add to Scene and Action** button that inserts an inline `<Subject N> - Label "Labelname"` pill directly into the **Scene and action** prompt box, rendering out cleanly as plain `<Subject N>` text in the Final Prompt.
- **Character Library**: Save reusable character profiles (up to **9 reference images**, a multi-line description up to 10,000 characters, and an optional reference voice clip) on the server (`/characters`, `.h3char.json` export/import bundles). When adding a multi-image character to Compose, pick the single reference image you want to load (paired with `Voice N` when present).
- **References Library**: Save reusable reference images (sets, locations, costumes, props) on the server (`/sets`, `.h3set.json` export/import bundles), and click **Use as First Frame** or **Add to slot** in the **References** tab (or Compose pickers) to populate the **First Frame** (`startFrame`) or load straight into the next available **Other References** slot (`Ref 4–9`).
- **Dual API Endpoints**:
  - **Gradio / Kaggle H3**: Connects directly to a Cloudflare-tunneled `run_h3.py` Gradio server with live `/aiq_progress` polling, LoRA metadata lookups, and stop/resume support.
  - **Pruna AI (`api.pruna.ai`)**: Server-proxied integration supporting `p-video-2-pro`, `p-video-2-pro-reference`, and `p-video-2` with automatic model switching whenever reference images or voices are attached.
- **Queue, Monitor & Video Archive**: Sequential job queue with a **Chain** toggle (available in Compose and Monitor → Up Next Queue) that automatically captures the previous video's last frame and attaches it as the first frame of the next queued video. Completed queue/chained videos are automatically added to the **Timeline** and upgraded to permanent `/videos` archive links once saved.
- **Timeline**: Videos from **Library** (`Server /videos` or playable **Run History** items) can be added manually via **+ Timeline** or the Timeline media bin, and queued videos are auto-added upon completion. Reorder clips with drag-and-drop, trim in/out points, mute individual clips, seek along the sequence ruler, and play the full sequence back with loop and speed controls. Sequences persist in browser `localStorage`.

## Getting Started (Express / Node.js)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure your server-side Pruna API key if using the Pruna AI endpoint:
   ```env
   PRUNA_API_KEY="your_pruna_api_key"
   ```
   > **Security:** `PRUNA_API_KEY` is read strictly on the server (`server.ts` or `public/api/pruna.php`). Never expose it in client-side code or `VITE_` variables.
3. Run the development server (port `3000`):
   ```bash
   npm run dev
   ```
4. Build and lint:
   ```bash
   npm run build
   npm run lint
   ```

## PHP Shared Hosting Deployment

The `public/api/` directory provides drop-in PHP equivalents for shared hosting environments (without Node.js):

- `public/api/pruna.php` — Proxy for Pruna AI health checks, `/v1/files` uploads, `/v1/predictions`, status polling, and authenticated video delivery streaming.
- `public/api/characters.php` — Server-side character asset and metadata storage.
- `public/api/sets.php` — Server-side set/location image and metadata storage.
- `public/api/videos.php` — Server-side `/videos` archive listing, saving, Pruna/remote video pulling, and `/videos/refs` archiving for referenced images, audio clips, and generation parameters.
- `public/api/fetch-media.php` — Server-side media URL fetcher with SSRF checks.

For PHP hosting, place `PRUNA_API_KEY` in the server environment or in `.env` above/inside the web root, and ensure PHP `cURL` is enabled with adequate request limits:

```ini
post_max_size = 64M
upload_max_filesize = 48M
memory_limit = 256M
```

## Pruna AI Notes & Troubleshooting

- **Reference images & voices auto-routing**: When you attach any character reference image or voice clip, the studio automatically routes the request to `p-video-2-pro-reference` even if `p-video-2-pro` or `p-video-2` was selected, so references and voice clips are never silently skipped.
- **Voice-only clips**: `p-video-2-pro-reference` requires at least one visual image (a reference image or start frame). Attach a character portrait or start frame alongside voice audio.
- **H3 prompt passthrough**: Every submission goes through `ensurePrunaH3Prompt()` so prompts are always sent in H3 structure, with `prompt_upsampler: "off"` on `p-video-2-pro` and `p-video-2-pro-reference`.
- **Start/end keyframe caveat**: On `p-video-2-pro-reference`, supplying `first_frame_image` or `last_frame_image` causes Pruna's backend to run its `turbo` prompt upsampler even when `prompt_upsampler: "off"` is sent. Remove keyframes if you need strict verbatim H3 prompt and scripted `<d>` dialogue behavior.
- **Upload limits**: Up to **9 images total** (including start/end frames, max **20 MB** each) and up to **3 audio clips** (max **45 MB** via the proxy, **15 seconds combined**).
- **Audio MIME & 15s combined auto-trim**: Non-standard audio MIME types (such as `audio/x-wav`) are normalized to canonical types (`audio/wav`, `audio/mpeg`, `audio/mp4`, `audio/flac`) on both client and server. When combined voice clip length exceeds Pruna's 15-second limit (for example, two 10s character clips), the client automatically trims the uploaded copies proportionally to fit within **13.5 seconds** as clean 16-bit PCM mono `audio/wav` (with a pure-JS WAV fallback) without modifying your saved character files.
- **Multi-speaker voice isolation**: Every `<Audio N>` is declared inside `subject_definitions:` with its paired character name, isolated in `retention_analysis:` so voices do not bleed or swap between speakers, and paired with a duration warning when 2+ lines are squeezed into a clip shorter than 8 seconds.
- **Dialogue required for voice references**: If voice clips are attached with no scripted dialogue lines, H3 marks them as `silent_reference`. Add lines in the **Dialogue Editor** so H3 speaks in the referenced voice timbre.
- **Large upload errors on PHP**: If PHP returns `413` mentioning `post_max_size`, compress the image/audio or raise `post_max_size` in your PHP configuration.
- **Server video archive (`/videos`)**: Completed Pruna delivery URLs (including relative `api/pruna.php?action=delivery&url=...` and `/api/pruna/delivery?url=...` proxy links) are unwrapped to the verified `https://api.pruna.ai/v1/predictions/delivery/...` address before downloading. Both Express and PHP block loopback, private, link-local, benchmarking, and CGNAT (`100.64.0.0/10`) ranges while allowing public addresses such as `100.51.x.x` used by `api.pruna.ai`, and report the blocked hostname if a remote host or redirect is rejected.
- **Debug mode (log cURL, dry run)**: Toggle **Debug mode (log cURL, dry run)** in either the **Event Log** header or **API Endpoint → Pruna AI** to record every Pruna request as a copy-pasteable cURL command (with HTTP status, latency, and response JSON). While enabled, media uploads still run so the logged payload contains real `/v1/files/` URLs, but the final `/v1/predictions` request is **not** sent to Pruna AI—only logged as a dry run. `PRUNA_API_KEY` is always redacted as `$PRUNA_API_KEY` and raw base64 media payloads are never dumped.
- **Proxy diagnostics**: The Monitor log displays each uploaded file ID, image/audio counts, active model, and H3 prompt mode. Server logs print concise non-secret summaries (`[pruna/files]` and `[pruna/predictions]`) without logging API keys, base64 payloads, or prompt text.

## Project Structure

```text
├── server.ts                  # Express server, Vite middleware, /api/* proxies
├── public/api/                # Drop-in PHP equivalents for shared hosting
├── src/
│   ├── App.tsx                # Workspace state, polling, queue, endpoint routing
│   ├── types.ts               # Shared TypeScript interfaces
│   ├── components/            # Composer, Monitor, Characters, References, Library, Timeline, Schema, Endpoint modal
│   └── lib/
│       ├── h3PromptBuilder.ts # Client-side H3 prompt & dialogue builder
│       ├── prunaClient.ts     # Pruna AI upload, H3 prompt enforcement, payload mapping
│       ├── gradioClient.ts    # Gradio / run_h3.py API client
│       ├── characterStore.ts  # Server-synced character profiles
│       ├── setStore.ts        # Server-synced set/location images
│       ├── jobMediaStore.ts   # IndexedDB snapshot cache for job images & audio
│       └── serverVideos.ts    # /videos & /videos/refs archive client
├── characters/                # Stored character metadata & media assets
├── sets/                      # Stored set metadata & image assets
└── videos/                    # Archived MP4s, thumbnails, refs/ (images & audio), and metadata
```
