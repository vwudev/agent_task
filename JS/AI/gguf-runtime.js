let requestSequence = 0;

function createRequestId() {
  return globalThis.crypto?.randomUUID?.() ?? `gguf-${Date.now()}-${requestSequence++}`;
}

export class GGUFLocalRuntime {
  constructor({ onStatus = () => {}, onCachedModels = () => {} } = {}) {
    this.onStatus = onStatus;
    this.onCachedModels = onCachedModels;
    this.worker = null;
    this.pendingRequests = new Map();
    this.modelLoaded = false;
    this.modelId = null;
    this.activeRequestId = null;
    this.status = {
      state: "idle",
      message: "Choose a local GGUF file or a public Hugging Face GGUF repository.",
      modelLoaded: false
    };
  }

  async loadLocalFiles(files) {
    if (!files?.length) throw new TypeError("Select at least one GGUF file.");
    return this.request("LOAD_LOCAL", { files: [...files] });
  }

  async loadHuggingFaceModel(model) {
    if (!model?.repository || !model?.file || !model?.revision) {
      throw new TypeError("Verify a Hugging Face GGUF repository and select a model file first.");
    }
    return this.request("LOAD_HF", { model });
  }

  async generate(messages, { onToken = () => {}, maxTokens = 1024 } = {}) {
    if (!this.modelLoaded) throw new Error("Load a GGUF model before sending a message.");
    if (!Array.isArray(messages) || messages.length === 0) throw new TypeError("At least one chat message is required.");
    return this.request("GENERATE", { messages, maxTokens }, { onToken });
  }

  async unload() {
    if (!this.worker || !this.modelLoaded) return;
    return this.request("UNLOAD");
  }

  abort() {
    if (
      !this.worker
      || !this.activeRequestId
      || !["downloading-gguf", "generating"].includes(this.status.state)
    ) return false;
    this.worker.postMessage({ type: "ABORT", requestId: this.activeRequestId });
    return true;
  }

  abortGeneration() {
    return this.abort();
  }

  async listCachedModels() {
    return this.request("CACHE_LIST");
  }

  async removeCachedModel(modelUrl) {
    if (typeof modelUrl !== "string" || !modelUrl) throw new TypeError("A cached model URL is required.");
    return this.request("CACHE_REMOVE", { modelUrl });
  }

  ensureWorker() {
    if (this.worker) return;
    if (typeof Worker !== "function") throw new Error("Web Workers are unavailable in this browser.");
    this.worker = new Worker(new URL("./gguf-inference-worker.js", import.meta.url), { type: "module" });
    this.worker.addEventListener("message", (event) => this.handleMessage(event.data));
    this.worker.addEventListener("error", (event) => {
      event.preventDefault();
      this.failWorker(event.message || "The GGUF inference worker stopped unexpectedly.");
    });
    this.worker.addEventListener("messageerror", () => this.failWorker("The GGUF worker returned an unreadable message."));
  }

  request(type, payload = {}, handlers = {}) {
    this.ensureWorker();
    if (this.activeRequestId) throw new Error("Another local AI operation is still in progress.");
    const requestId = createRequestId();
    this.activeRequestId = requestId;
    if (type === "LOAD_LOCAL" || type === "LOAD_HF") {
      this.modelLoaded = false;
      this.modelId = null;
    }
    this.publishStatus({
      state: type === "GENERATE" ? "generating" : "starting",
      message: type === "GENERATE" ? "Generating a response locally…" : "Preparing the local model…",
      modelLoaded: this.modelLoaded,
      modelId: this.modelId
    });
    return new Promise((resolve, reject) => {
      this.pendingRequests.set(requestId, { resolve, reject, handlers, operation: type });
      try {
        this.worker.postMessage({ type, requestId, ...payload });
      } catch (error) {
        this.pendingRequests.delete(requestId);
        this.activeRequestId = null;
        reject(error);
      }
    });
  }

  handleMessage(message) {
    if (!message || typeof message !== "object") return;
    const pending = this.pendingRequests.get(message.requestId);
    if (message.type === "TOKEN") {
      pending?.handlers.onToken?.(message.text);
      return;
    }
    if (message.type === "CACHED_MODELS") {
      this.onCachedModels(message.models);
      return;
    }
    if (message.type === "STATUS") {
      const cacheOperation = ["cache-listed", "cache-removed"].includes(message.status);
      if (message.status === "model-ready") {
        this.modelLoaded = true;
        this.modelId = message.modelId ?? this.modelId;
      } else if (["unloaded", "cache-listed", "cache-removed"].includes(message.status)) {
        if (message.status === "unloaded") {
          this.modelLoaded = false;
          this.modelId = null;
        }
      }
      if (!cacheOperation) {
        this.publishStatus({
          state: message.status,
          message: message.message,
          progress: Number.isFinite(message.progress) ? message.progress : null,
          modelLoaded: this.modelLoaded,
          modelId: message.modelId ?? this.modelId
        });
      }
      pending?.handlers.onProgress?.(message);
      if (message.complete && pending) {
        this.pendingRequests.delete(message.requestId);
        this.activeRequestId = null;
        pending.resolve({ status: message.status, modelId: message.modelId ?? this.modelId });
      }
      return;
    }
    if (message.type === "ERROR") {
      const error = new Error(message.message || "The GGUF model operation failed.");
      error.name = "RuntimeError";
      error.code = message.code || "GGUF_RUNTIME_ERROR";
      if (message.operation === "LOAD_MODEL" || message.code === "INSUFFICIENT_RESOURCES") {
        this.modelLoaded = false;
        this.modelId = null;
      }
      if (!["CACHE_LIST", "CACHE_REMOVE"].includes(message.operation)) {
        this.publishStatus({
          state: message.code === "CANCELLED" ? "cancelled" : "error",
          message: error.message,
          errorCode: error.code,
          modelLoaded: this.modelLoaded,
          modelId: this.modelId
        });
      }
      if (pending) {
        this.pendingRequests.delete(message.requestId);
        this.activeRequestId = null;
        if (message.code === "CANCELLED") {
          pending.resolve({
            status: pending.operation === "GENERATE" ? "generation-cancelled" : "cancelled",
            modelId: this.modelId
          });
        }
        else pending.reject(error);
      }
    }
  }

  publishStatus(status) {
    this.status = { ...this.status, ...status };
    this.onStatus(this.status);
  }

  failWorker(message) {
    this.worker?.terminate();
    this.worker = null;
    this.modelLoaded = false;
    this.modelId = null;
    this.activeRequestId = null;
    const error = new Error(message);
    error.code = "WORKER_FAILURE";
    this.publishStatus({
      state: "error",
      message,
      modelLoaded: false,
      modelId: null
    });
    this.pendingRequests.forEach((request) => request.reject(error));
    this.pendingRequests.clear();
  }
}
