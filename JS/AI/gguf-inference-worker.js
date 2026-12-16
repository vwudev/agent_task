const WLLAMA_MODULE_URL = "https://esm.run/@wllama/wllama@4.1.0";
const WLLAMA_WASM_URL = "https://cdn.jsdelivr.net/npm/@wllama/wllama@4.1.0/esm/wasm/wllama.wasm";

let Wllama;
let engine;
let activeOperation = null;
let activeModelId = null;
let activeModelCacheUrl = null;
let activeLoadController = null;

function sendStatus(requestId, status, message, options = {}) {
  self.postMessage({
    type: "STATUS",
    requestId,
    status,
    message,
    complete: options.complete === true,
    ...(Number.isFinite(options.progress) ? { progress: options.progress } : {}),
    ...(options.modelId ? { modelId: options.modelId } : {})
  });
}

function formatError(error, operation) {
  const detail = error instanceof Error ? error.message : String(error);
  if (/abort/i.test(detail) || error?.name === "AbortError") {
    return { code: "CANCELLED", message: "The operation was cancelled." };
  }
  if (/out of memory|allocation failed|memory access out of bounds|wasm.*memory/i.test(detail)) {
    return { code: "INSUFFICIENT_RESOURCES", message: "The browser could not allocate enough memory for this GGUF model. Try a smaller quantized model." };
  }
  if (/failed to fetch|network|download|connection|http [45]\d\d/i.test(detail)) {
    return { code: "NETWORK_ERROR", message: `Model download failed: ${detail}` };
  }
  if (operation === "LOAD_MODEL") {
    return { code: "GGUF_LOAD_FAILED", message: `This GGUF could not be loaded. Verify the file and its architecture/tokenizer support: ${detail}` };
  }
  if (operation === "GENERATE") {
    return { code: "GENERATION_FAILED", message: `Local GGUF inference failed: ${detail}` };
  }
  return { code: "GGUF_RUNTIME_ERROR", message: detail };
}

function sendError(requestId, operation, error) {
  const { code, message } = formatError(error, operation);
  if (operation === "LOAD_MODEL" || code === "INSUFFICIENT_RESOURCES") {
    activeModelId = null;
    activeModelCacheUrl = null;
  }
  self.postMessage({ type: "ERROR", requestId, operation, code, message });
}

async function ensureEngine(requestId) {
  if (engine) return engine;
  sendStatus(requestId, "initializing-gguf-runtime", "Loading the pinned GGUF WebAssembly runtime…");
  const module = await import(WLLAMA_MODULE_URL);
  Wllama = module.Wllama;
  if (typeof Wllama !== "function") throw new Error("The pinned GGUF runtime did not expose its Wllama engine.");
  engine = new Wllama({ default: WLLAMA_WASM_URL }, {
    allowOffline: true,
    parallelDownloads: 3
  });
  return engine;
}

function validateLocalGgufFiles(files) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("Choose at least one .gguf file.");
  }
  const orderedFiles = [...files].sort((left, right) =>
    left.name.localeCompare(right.name, undefined, { numeric: true })
  );
  if (orderedFiles.some((file) => !file.name.toLowerCase().endsWith(".gguf") || file.size === 0)) {
    throw new Error("Select non-empty .gguf files only.");
  }
  const firstFile = orderedFiles[0].name.match(/^(.*)-00001-of-(\d{5})\.gguf$/i);
  if (firstFile) {
    const expectedShards = Number(firstFile[2]);
    if (orderedFiles.length !== expectedShards) {
      throw new Error(`This split model requires ${expectedShards} GGUF shards; ${orderedFiles.length} were selected.`);
    }
    for (let index = 0; index < expectedShards; index += 1) {
      const expectedName = `${firstFile[1]}-${String(index + 1).padStart(5, "0")}-of-${firstFile[2]}.gguf`;
      if (orderedFiles[index].name !== expectedName) {
        throw new Error(`The split GGUF set is incomplete or out of sequence (missing ${expectedName}).`);
      }
    }
  } else if (orderedFiles.length > 1) {
    throw new Error("Multiple GGUF files are accepted only when they form a complete numbered shard set.");
  }
  return orderedFiles;
}

async function assertGgufMagic(file) {
  const signature = await file.slice(0, 4).text();
  if (signature !== "GGUF") throw new Error(`${file.name} does not have a GGUF file header.`);
}

async function loadLocal(requestId, files) {
  if (activeOperation) throw new Error("Wait for the current model operation to finish.");
  activeOperation = { requestId, kind: "load" };
  try {
    const validatedFiles = validateLocalGgufFiles(files);
    await Promise.all(validatedFiles.map(assertGgufMagic));
    const runtime = await ensureEngine(requestId);
    const modelId = `local:${validatedFiles.map((file) => file.name).join(",")}`;
    sendStatus(requestId, "loading-gguf", "Reading GGUF metadata and initializing local inference…", { modelId });
    await runtime.loadModel(validatedFiles);
    activeModelId = modelId;
    activeModelCacheUrl = null;
    sendStatus(requestId, "model-ready", "GGUF loaded. Inference is running locally.", {
      modelId,
      complete: true
    });
  } finally {
    activeOperation = null;
  }
}

async function loadFromHuggingFace(requestId, { repository, revision, file }) {
  if (activeOperation) throw new Error("Wait for the current model operation to finish.");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(repository || "")) {
    throw new Error("The Hugging Face repository must use owner/model-name format.");
  }
  if (typeof file !== "string" || !file.toLowerCase().endsWith(".gguf")) {
    throw new Error("Choose a .gguf file from the verified Hugging Face repository.");
  }
  activeOperation = { requestId, kind: "load" };
  activeLoadController = new AbortController();
  try {
    const runtime = await ensureEngine(requestId);
    const encodedRepository = repository.split("/").map(encodeURIComponent).join("/");
    const encodedFile = file.split("/").map(encodeURIComponent).join("/");
    const ref = encodeURIComponent(revision || "main");
    const url = `https://huggingface.co/${encodedRepository}/resolve/${ref}/${encodedFile}`;
    const modelId = `hf:${repository}/${file}`;
    sendStatus(requestId, "downloading-gguf", "Downloading GGUF from Hugging Face…", { modelId });
    await runtime.loadModelFromUrl(url, {
      signal: activeLoadController.signal,
      retries: 5,
      progressCallback: ({ loaded, total }) => {
        sendStatus(
          requestId,
          "downloading-gguf",
          total > 0 ? `Downloading GGUF: ${Math.floor((loaded / total) * 100)}%` : "Downloading GGUF…",
          { progress: total > 0 ? Math.min(1, loaded / total) : null, modelId }
        );
      }
    });
    activeModelId = modelId;
    activeModelCacheUrl = url;
    sendStatus(requestId, "loading-gguf", "Download complete. Initializing model and tokenizer…", { modelId });
    const models = await runtime.modelManager.list();
    const cachedModel = models.find((model) => model.url === url);
    if (!cachedModel) throw new Error("The model downloaded but was not found in the local model cache.");
    await runtime.loadModel(cachedModel);
    sendStatus(requestId, "model-ready", "GGUF loaded. Inference is running locally.", {
      modelId,
      complete: true
    });
  } finally {
    activeLoadController = null;
    activeOperation = null;
  }
}

async function generate(requestId, messages, maxTokens) {
  if (!engine?.isModelLoaded() || !activeModelId) throw new Error("Load a GGUF model before sending a message.");
  if (activeOperation) throw new Error("A local AI operation is already in progress.");
  activeOperation = { requestId, kind: "generation" };
  const controller = new AbortController();
  activeLoadController = controller;
  sendStatus(requestId, "generating", "Generating a response locally…", { modelId: activeModelId });
  try {
    const stream = await engine.createChatCompletion({
      messages,
      stream: true,
      max_tokens: Number.isInteger(maxTokens) && maxTokens > 0 ? maxTokens : 1024,
      temperature: 0.7,
      abortSignal: controller.signal
    });
    for await (const chunk of stream) {
      const text = chunk.choices?.[0]?.delta?.content;
      if (typeof text === "string" && text) self.postMessage({ type: "TOKEN", requestId, text });
    }
    sendStatus(requestId, "model-ready", "Response complete.", { modelId: activeModelId, complete: true });
  } finally {
    activeLoadController = null;
    activeOperation = null;
  }
}

async function unload(requestId, { notify = true } = {}) {
  if (activeOperation) throw new Error("Stop the current local AI operation before unloading the model.");
  if (engine) {
    const previousEngine = engine;
    await previousEngine.exit();
    engine = null;
  }
  activeModelId = null;
  activeModelCacheUrl = null;
  if (notify) sendStatus(requestId, "unloaded", "Model resources released.", { complete: true });
}

async function listCachedModels(requestId) {
  const runtime = await ensureEngine(requestId);
  const models = await runtime.modelManager.list();
  self.postMessage({
    type: "CACHED_MODELS",
    requestId,
    models: models.map((model) => ({
      id: model.url,
      url: model.url,
      size: Number.isFinite(model.size) && model.size >= 0 ? model.size : null,
      status: model.size < 0 ? "deleted" : "cached",
      active: model.url === activeModelCacheUrl
    }))
  });
  sendStatus(requestId, "cache-listed", "GGUF cache information loaded.", { complete: true });
}

async function removeCachedModel(requestId, modelUrl) {
  if (activeOperation) throw new Error("Stop the current local AI operation before removing cached models.");
  let runtime = await ensureEngine(requestId);
  let models = await runtime.modelManager.list();
  let model = models.find((entry) => entry.url === modelUrl);
  if (!model) throw new Error("That GGUF model is not present in the browser cache.");
  const wasActive = model.url === activeModelCacheUrl;
  if (wasActive) {
    await unload(requestId, { notify: false });
    runtime = await ensureEngine(requestId);
    models = await runtime.modelManager.list();
    model = models.find((entry) => entry.url === modelUrl);
    if (!model) throw new Error("The cached GGUF model disappeared while releasing it.");
  }
  await model.remove();
  if (wasActive) sendStatus(requestId, "unloaded", "Model resources released.");
  sendStatus(requestId, "cache-removed", "Cached GGUF files removed.", { complete: true });
}

self.addEventListener("message", (event) => {
  const message = event.data;
  if (!message || typeof message !== "object" || typeof message.type !== "string") return;
  const { type, requestId } = message;
  const operation = async () => {
    switch (type) {
      case "LOAD_LOCAL":
        await loadLocal(requestId, message.files);
        break;
      case "LOAD_HF":
        await loadFromHuggingFace(requestId, message.model);
        break;
      case "GENERATE":
        await generate(requestId, message.messages, message.maxTokens);
        break;
      case "ABORT":
        if (activeOperation?.requestId === requestId && activeLoadController) {
          activeLoadController.abort();
          sendStatus(requestId, "cancelling", "Cancelling the active operation…");
        }
        break;
      case "UNLOAD":
        await unload(requestId);
        break;
      case "CACHE_LIST":
        await listCachedModels(requestId);
        break;
      case "CACHE_REMOVE":
        await removeCachedModel(requestId, message.modelUrl);
        break;
      default:
        throw new Error(`Unsupported GGUF worker operation: ${type}`);
    }
  };
  operation().catch((error) => sendError(requestId, type === "LOAD_LOCAL" || type === "LOAD_HF" ? "LOAD_MODEL" : type, error));
});
