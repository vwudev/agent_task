const WEBLLM_MODULE_URL = "https://esm.run/@mlc-ai/web-llm@0.2.89";

let webLLM;
let engine;
let currentModelId = null;
let activeGeneration = null;
let modelLoadRequestId = null;
let initializing = null;
let loadingModel = false;
let unloadingModel = false;

class WorkerRuntimeError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "WorkerRuntimeError";
    this.code = code;
  }
}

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

function describeError(error, operation) {
  if (error instanceof WorkerRuntimeError) return { code: error.code, detail: error.message };
  const detail = error instanceof Error ? error.message : String(error);
  if (/already been disposed|object.{0,30}disposed|disposed.{0,30}object/i.test(detail)) {
    return { code: "MODEL_DISPOSED", detail };
  }
  if (/device lost|out of memory|allocation failed|insufficient.{0,30}(memory|resource)|buffer.{0,30}limit/i.test(detail)) {
    return { code: "INSUFFICIENT_GPU_RESOURCES", detail };
  }
  if (/webgpu|gpu adapter|requestadapter/i.test(detail)) {
    return { code: "WEBGPU_UNAVAILABLE", detail };
  }
  if (/failed to fetch|network|download|connection|cors|http [45]\d\d/i.test(detail)) {
    return { code: "NETWORK_ERROR", detail };
  }
  if (operation === "UNLOAD") return { code: "UNLOAD_FAILED", detail };
  if (operation === "INITIALIZE") return { code: "RUNTIME_INITIALIZATION_FAILED", detail };
  if (operation === "LOAD_MODEL") return { code: "MODEL_INITIALIZATION_FAILED", detail };
  return { code: "GENERATION_FAILED", detail };
}

function sendError(requestId, operation, error) {
  const { code, detail } = describeError(error, operation);
  const messages = {
    WEBGPU_UNAVAILABLE: "WebGPU is unavailable or the browser did not provide a compatible GPU adapter.",
    INSUFFICIENT_GPU_RESOURCES: "The GPU could not allocate enough resources for this model. Close other GPU-heavy tabs and try again.",
    NETWORK_ERROR: "WebLLM or model files could not be downloaded. Check your connection and try again.",
    MODEL_DISPOSED: "The browser released the model's WebGPU resources during inference. Load the model again; if it repeats, close other GPU-heavy tabs and try a smaller model.",
    RUNTIME_INITIALIZATION_FAILED: `WebLLM could not initialize: ${detail}`,
    MODEL_INITIALIZATION_FAILED: `The model could not be initialized: ${detail}`,
    GENERATION_FAILED: `Local response generation failed: ${detail}`
  };
  self.postMessage({
    type: "ERROR",
    requestId,
    operation,
    code,
    message: messages[code] || detail
  });
}

async function initialize(requestId) {
  if (unloadingModel) throw new WorkerRuntimeError("Wait for the current model operation to finish.", "BUSY");
  if (engine) {
    sendStatus(requestId, currentModelId ? "model-ready" : "runtime-ready",
      currentModelId ? "The local model is ready." : "WebLLM is ready. Load the model to begin.",
      { complete: true, modelId: currentModelId });
    return;
  }
  if (initializing) {
    await initializing;
    sendStatus(requestId, "runtime-ready", "WebLLM is ready. Load the model to begin.", { complete: true });
    return;
  }

  initializing = (async () => {
    if (self.isSecureContext === false) {
      throw new WorkerRuntimeError("A secure context is required for WebGPU.", "WEBGPU_UNAVAILABLE");
    }
    const gpu = self.navigator?.gpu;
    if (typeof gpu?.requestAdapter !== "function") {
      throw new WorkerRuntimeError("This browser does not expose the WebGPU adapter API.", "WEBGPU_UNAVAILABLE");
    }
    let adapter;
    try {
      adapter = await gpu.requestAdapter();
    } catch (error) {
      throw new WorkerRuntimeError(
        error instanceof Error ? error.message : "The GPU adapter request failed.",
        "WEBGPU_UNAVAILABLE"
      );
    }
    if (!adapter) throw new WorkerRuntimeError("The browser did not provide a GPU adapter.", "WEBGPU_UNAVAILABLE");

    sendStatus(requestId, "initializing", "Loading the pinned WebLLM runtime…");
    webLLM = await import(WEBLLM_MODULE_URL);
    engine = new webLLM.MLCEngine({
      logLevel: "WARN",
      initProgressCallback: (report) => {
        if (modelLoadRequestId) {
          sendStatus(
            modelLoadRequestId,
            "loading-model",
            report.text || "Loading model files…",
            { progress: report.progress, modelId: currentModelId || undefined }
          );
        }
      }
    });
  })();

  try {
    await initializing;
    sendStatus(requestId, "runtime-ready", "WebLLM is ready. Load the model to begin.", { complete: true });
  } finally {
    initializing = null;
  }
}

async function getWebLLMModule() {
  webLLM ??= await import(WEBLLM_MODULE_URL);
  return webLLM;
}

async function loadModel(requestId, modelId) {
  if (!engine) throw new WorkerRuntimeError("Initialize WebLLM before loading a model.", "RUNTIME_NOT_INITIALIZED");
  if (loadingModel || unloadingModel || activeGeneration) {
    throw new WorkerRuntimeError("Another local AI operation is already in progress.", "BUSY");
  }
  loadingModel = true;
  modelLoadRequestId = requestId;
  currentModelId = null;
  sendStatus(requestId, "loading-model", "Downloading model files from Hugging Face and initializing WebGPU…", { modelId });
  try {
    await engine.reload(modelId);
    currentModelId = modelId;
    sendStatus(requestId, "model-ready", "Model ready. Responses are generated on this device.", {
      complete: true,
      modelId
    });
  } catch (error) {
    currentModelId = null;
    throw error;
  } finally {
    modelLoadRequestId = null;
    loadingModel = false;
  }
}

async function generate(requestId, messages, maxTokens) {
  if (!engine || !currentModelId) {
    throw new WorkerRuntimeError("Load a model before generating a response.", "MODEL_NOT_LOADED");
  }
  if (loadingModel || unloadingModel || activeGeneration) {
    throw new WorkerRuntimeError("Another local AI operation is already in progress.", "BUSY");
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new WorkerRuntimeError("At least one chat message is required.", "INVALID_MESSAGES");
  }

  const generation = { requestId, aborted: false };
  activeGeneration = generation;
  sendStatus(requestId, "generating", "Generating a response locally…", { modelId: currentModelId });
  try {
    const stream = await engine.chat.completions.create({
      messages,
      stream: true,
      max_tokens: Number.isInteger(maxTokens) && maxTokens > 0 ? maxTokens : 1024,
      temperature: 0.7
    });
    for await (const chunk of stream) {
      const text = chunk.choices?.[0]?.delta?.content;
      if (!generation.aborted && typeof text === "string" && text) {
        self.postMessage({ type: "TOKEN", requestId, text });
      }
    }
    sendStatus(
      requestId,
      generation.aborted ? "generation-cancelled" : "model-ready",
      generation.aborted ? "Generation stopped." : "Response complete.",
      { complete: true, modelId: currentModelId }
    );
  } catch (error) {
    if (generation.aborted) {
      sendStatus(requestId, "generation-cancelled", "Generation stopped.", {
        complete: true,
        modelId: currentModelId
      });
    } else {
      throw error;
    }
  } finally {
    activeGeneration = null;
  }
}

async function unload(requestId) {
  if (activeGeneration || loadingModel || unloadingModel) {
    throw new WorkerRuntimeError("Stop the current operation before unloading the model.", "BUSY");
  }
  unloadingModel = true;
  sendStatus(requestId, "unloading", "Releasing model resources…");
  try {
    if (engine && currentModelId) await engine.unload();
    currentModelId = null;
    sendStatus(requestId, "unloaded", "Model resources released.", { complete: true });
  } finally {
    unloadingModel = false;
  }
}

async function getCacheStatus(requestId, modelId) {
  const module = await getWebLLMModule();
  const cached = await module.hasModelInCache(modelId);
  self.postMessage({ type: "CACHE_STATUS", requestId, modelId, cached });
  sendStatus(requestId, "cache-status-ready", cached ? "Cached model files are available." : "No cached model files were found.", {
    complete: true,
    modelId
  });
}

async function removeCachedModel(requestId, modelId) {
  if (currentModelId === modelId) {
    throw new WorkerRuntimeError("Unload this model before removing its cached files.", "MODEL_LOADED");
  }
  const module = await getWebLLMModule();
  await module.deleteModelAllInfoInCache(modelId);
  sendStatus(requestId, "cache-removed", "Cached WebLLM model files removed.", { complete: true, modelId });
}

self.addEventListener("message", (event) => {
  const message = event.data;
  if (!message || typeof message !== "object" || typeof message.type !== "string") return;
  const { type, requestId } = message;

  const operation = async () => {
    switch (type) {
      case "INITIALIZE":
        await initialize(requestId);
        break;
      case "LOAD_MODEL":
        await loadModel(requestId, message.modelId);
        break;
      case "GENERATE":
        await generate(requestId, message.messages, message.maxTokens);
        break;
      case "ABORT":
        if (activeGeneration && activeGeneration.requestId === requestId) {
          activeGeneration.aborted = true;
          engine.interruptGenerate();
          sendStatus(requestId, "stopping-generation", "Stopping generation…", { modelId: currentModelId });
        }
        break;
      case "UNLOAD":
        await unload(requestId);
        break;
      case "CACHE_STATUS":
        await getCacheStatus(requestId, message.modelId);
        break;
      case "CACHE_REMOVE":
        await removeCachedModel(requestId, message.modelId);
        break;
      default:
        throw new WorkerRuntimeError(`Unsupported inference worker operation: ${type}`, "UNKNOWN_OPERATION");
    }
  };

  operation().catch((error) => sendError(requestId, type, error));
});
