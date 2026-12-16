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

## Local model

- The initial model is `Llama-3.2-1B-Instruct-q4f16_1-MLC`, from the official WebLLM prebuilt model configuration.
- WebLLM `0.2.89` is pinned and loaded as a browser ES module from `esm.run` inside the inference worker.
- Model files are downloaded from Hugging Face when you choose **Load model**. The first load requires an internet connection and can use substantial storage and GPU resources; browser storage estimates do not guarantee capacity.
- WebGPU availability and model fit depend on the browser and device. Loading can fail on unsupported GPUs or when resources are insufficient. No model weights are included in this repository.
- WebLLM and browser-managed caches may retain runtime/model artifacts, subject to browser storage policies. Conversations remain in page memory and are not persisted.

## Features and limitations

- Responsive light and dark chat interface with multi-conversation controls.
- Safe Markdown rendering, code copying/highlighting, timestamps, progressive local output, and a stop-generation control.
- User-triggered checks for WebGPU, workers, IndexedDB, OPFS, and estimated browser storage.
- The renderer supports common Markdown blocks and inline formatting, plus fenced code highlighting for common languages. Raw HTML is shown as text; tables and nested lists are not implemented.
- Conversations are held in page memory for the current visit. This phase does not add persistent chat storage.

All application code is static HTML, CSS, and JavaScript. No backend or production Node.js runtime is required. Inference is performed locally by WebLLM; the runtime module and model artifacts must be fetched from their pinned/runtime and Hugging Face distribution sources.
