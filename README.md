# VwuAI

VwuAI is a static, browser-based local AI chat application. WebLLM runs model inference in a dedicated Web Worker using WebGPU. Chat messages and inference stay in the browser; the app has no backend and does not call an inference API.

## Run locally

Serve this directory with any static file server, then open its `http://localhost` URL. ES modules and service workers require a secure context; GitHub Pages provides HTTPS.

## Deploy to GitHub Pages

1. Push the project to a GitHub repository.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**.
4. Select the `main` branch and `/ (root)`, then save.
5. Open the published Pages URL. All application files use relative paths, so the site also works under a repository subpath.

The service worker caches the application shell for offline loading after the first successful visit. GitHub Pages serves the site over HTTPS, as required for service workers.

## Local models

- The model manager lists verified WebLLM models from the official WebLLM `0.2.89` prebuilt configuration. That pinned version loads as a browser ES module from `esm.run` inside the inference worker.
- Model files are downloaded from Hugging Face when you choose **Load model**. Download sizes are shown only when verified; browser storage estimates do not guarantee capacity.
- GGUF models use the separate `@wllama/wllama` `4.1.0` WebAssembly runtime, loaded from pinned browser module and WASM URLs in its worker. Select local `.gguf` files (including complete numbered shard sets), or find a public Hugging Face repository and choose one of its GGUF files.
- The Hugging Face lookup confirms that a public repository and GGUF file exist; it cannot establish that the model architecture, tokenizer, or file will load. The GGUF runtime checks compatibility while loading and reports failures. Private/gated repositories are not supported.
- GGUF and WebLLM use different runtimes; only one model is kept active when switching between them. The model manager can inspect and remove cached artifacts where the runtime supports it.
- The first load requires an internet connection for the runtime and/or model files and can use substantial storage and GPU or system memory resources.
- WebGPU availability and model fit depend on the browser and device. Loading can fail on unsupported GPUs or when resources are insufficient. No model weights are included in this repository.
- WebLLM and browser-managed caches may retain runtime/model artifacts, subject to browser storage policies. Conversations remain in page memory and are not persisted.

## Features and limitations

- Responsive light and dark chat interface with multi-conversation controls.
- Safe Markdown rendering, code copying/highlighting, timestamps, progressive local output, and a stop-generation control.
- Searchable verified WebLLM model catalog, model switching, progress and cancellation controls, public Hugging Face GGUF discovery, local GGUF import, and cache management.
- User-triggered checks for WebGPU, workers, IndexedDB, OPFS, and estimated browser storage.
- The renderer supports common Markdown blocks and inline formatting, plus fenced code highlighting for common languages. Raw HTML is shown as text; tables and nested lists are not implemented.
- Conversations are held in page memory for the current visit. This phase does not add persistent chat storage.

All application code is static HTML, CSS, and JavaScript. No backend or production Node.js runtime is required. Inference runs locally in WebLLM or the optional GGUF WebAssembly runtime; runtime modules and model artifacts are fetched from their pinned CDN/Hugging Face distribution sources. The service worker caches the application shell, not external runtime modules or model weights.

## v1.0 local data and privacy

- Conversations and application settings are stored in IndexedDB under `vwuai-local`. Conversation messages are stored separately from model caches.
- Conversations are restored after reload. Export creates a validated JSON backup; import validates IDs, roles, timestamps, message limits, and the VwuAI export format.
- The Storage API estimate is informational only. Browser quotas, eviction, and persistent-storage permission are controlled by the browser.
- The service worker caches the static application shell for an offline application load. It does not cache external model weights or blindly cache large downloads.
- Hugging Face model downloads and pinned runtime module/CDN requests require network access. Private conversation text is not sent to those services. Hugging Face repository verification sends only repository identifiers; model downloads retrieve model files directly.
- Markdown is rendered with text nodes and a restricted syntax renderer. Raw HTML is not inserted into the DOM.

## Architecture

- `index.html` provides the semantic application shell and settings controls.
- `CSS/` contains modular layout, component, chat, theme, and responsive styles.
- `JS/Chat/` owns conversations, streaming state, and sanitized message rendering.
- `JS/AI/` owns capability detection, WebLLM, GGUF runtime workers, and model catalog validation.
- `JS/Storage/local-database.js` owns the versioned IndexedDB schema and conversation/settings persistence.
- `JS/app.js` coordinates UI state and runtime integration.
- `sw.js` owns static application-shell caching and offline navigation fallback.

## Browser support and limitations

WebGPU support is browser/device dependent. Chromium-family browsers with WebGPU are the primary target. Firefox and Safari support varies and should be treated as limited until a local adapter is detected. Web Workers, IndexedDB, the Storage API, and HTTPS/localhost are required for complete functionality. GGUF support depends on `@wllama/wllama` compatibility and the specific GGUF architecture.

The test environment used for development did not provide a GPU adapter or successfully access pinned CDN modules, so actual WebLLM/WebAssembly model download and streamed inference could not be verified. No successful model test is claimed.
