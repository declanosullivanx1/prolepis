# Prolepsis — Voice-Triggered Context & Audio Capture PWA

* **UUIDv7:** `019b5b9c-6701-7fa1-b101-12093847af01`
* **SemVer:** `10.0.0`
* **Timestamp (UTC):** `2026-12-26T12:38:00Z`
* **Deployment Target:** Cloudflare Pages + Pages Functions
* **Accessibility Target:** WCAG 2.2 AAA Compliant

Prolepsis is an edge-first, zero-framework, privacy-focused Progressive Web App (PWA) designed for retrospective voice capture. Utilizing an uninterrupted 3-second Float32 circular pre-roll PCM ring buffer in an `AudioWorklet`, Prolepsis captures, conditions, and encrypts speech and environmental telemetry without clipping opening syllables.

---

## Directory Architecture

```
prolepsis/
├── README.md                           # Architecture and setup guide
├── requirements.txt                    # Development environment dependencies
├── _headers                            # Cloudflare Pages security & COOP/COEP headers
├── manifest.webmanifest                # Standalone PWA installation manifest
├── sw.js                               # Offline service worker & asset cache
├── index.html                          # Semantic HTML5 application shell & ARIA live regions
├── styles.css                          # High-contrast WCAG 2.2 AAA responsive CSS3
├── js/
│   ├── app.js                          # Main application controller & FSM orchestrator
│   ├── db.js                           # IndexedDB persistence & UUIDv7 generator
│   ├── core/
│   │   └── audio-ring-processor.js     # AudioWorklet 3-second circular PCM ring buffer
│   ├── dsp/
│   │   └── adaptive-vad.js             # Minimum-statistics noise floor tracking VAD
│   ├── ml/
│   │   └── wakeword-engine.js          # Sliding-window MFCC keyword spotter
│   └── security/
│       └── crypto-envelope.js          # WebCrypto AES-256-GCM envelope encryption
└── functions/
    └── api/
        └── refine-stream.js            # Cloudflare Pages Function (SSE Edge LLM proxy)
```

---

## Local Setup & Development

### Prerequisites
* **Python 3.10+** (for scaffolding and running test utilities)
* **Node.js 20+** (optional, for local Cloudflare Pages emulation via Wrangler)
* Modern web browser supporting `AudioWorklet`, `IndexedDB`, and `WebCrypto` (Chromium 115+, Safari 17+, Firefox 120+)

### Setup Instructions
1. **Bootstrap the workspace:**
   ```bash
   python3 scaffold_prolepsis.py
   ```
2. **Install local development dependencies:**
   ```bash
   pip install -r requirements.txt
   ```
3. **Run local static server:**
   ```bash
   # Using Python built-in HTTP server:
   python3 -m http.server 8080 --directory prolepsis
   ```
   Open `http://localhost:8080` in a supported browser.

---

## Cloudflare Pages Deployment

### Method A: Direct Cloudflare Pages Git Integration
1. Push this repository to GitHub or GitLab.
2. In the Cloudflare Dashboard, navigate to **Compute (Workers) > Pages**.
3. Select **Connect to Git** and choose the `prolepsis` repository.
4. Configure build settings:
   * **Framework preset:** `None`
   * **Build output directory:** `.` (root)
5. Click **Save and Deploy**.

### Method B: Wrangler CLI Deployment
```bash
npm install -g wrangler
cd prolepsis
wrangler pages deploy . --project-name prolepsis
```

---

## Mobile Optimization & Verification

* **Cross-Origin Isolation:** The `_headers` file enforces `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` to enable high-resolution timers and `SharedArrayBuffer` memory concurrency.
* **Background Audio Persistence:** Combines the W3C Screen Wake Lock API with a sub-audible ($1\,	ext{Hz}$ at $-60\,	ext{dBFS}$) looped audio carrier to prevent mobile WebKit/Blink audio suspension when backgrounded.
* **Touch Targets:** All interactive touch elements strictly adhere to $\ge 48	imes 48\,	ext{px}$ targets.\n