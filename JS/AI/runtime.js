import { ModelCatalog } from "./model-catalog.js";

let requestSequence = 0;

function createRequestId() {
  return globalThis.crypto?.randomUUID?.() ?? `runtime-${Date.now()}-${requestSequence++}`;
}

export class RuntimeError extends Error {
  constructor(message, code = "RUNTIME_ERROR", operation = "") {
    super(message);
    this.name = "RuntimeError";
    this.code = code;
    this.operation = operation;
  }
}

export class LocalAIRuntime {
  constructor({ onStatus = () => {} } = {}) {
    this.onStatus = onStatus;
    this.worker = null;
    this.pendingRequests = new Map();
    this.initializationPromise = null;
    this.catalog = new ModelCatalog();
    this.runtimeReady = false;
    this.modelLoaded = false;
    this.modelId = null;
    this.activeGenerationId = null;
    this.isUnloading = false;
    this.status = {
      state: "idle",
      message: "Load the local model to enable inference.",
      modelLoaded: false
    };
  }

  async getModelCatalog() {
    return this.catalog.load();
  }

  async initialize() {
    if (this.runtimeReady) return;
    if (this.initializationPromise) return this.initializationPromise;
    this.createWorker();
    this.publishStatus({
      state: "initializing",
      message: "Checking WebGPU and initializing WebLLM…"
    });
    this.initializationPromise = this.request("INITIALIZE");
    try {
      await this.initializationPromise;
    } finally {
      this.initializationPromise = null;
    }
  }

  async loadModel(modelId, onProgress = () => {}) {
    if (typeof modelId !== "string" || !modelId) {
      throw new TypeError("A model ID is required.");
    }
    if (this.activeGenerationId || this.isUnloading) {
      throw new RuntimeError("Stop the current local AI operation before loading a model.", "BUSY", "LOAD_MODEL");
    }
    await this.initialize();
    this.modelLoaded = false;
    this.modelId = null;
    this.publishStatus({
      state: "loading-model",
      message: "Preparing to download and load model files…",
      modelLoaded: false,
      modelId
    });
    return this.request("LOAD_MODEL", { modelId }, { onProgress });
  }

  cancelModelLoad() {
    if (!this.worker || this.status.state !== "loading-model") return false;
    this.worker.terminate();
    this.worker = null;
    this.runtimeReady = false;
    this.modelLoaded = false;
    this.modelId = null;
    this.initializationPromise = null;
    const error = new RuntimeError("The model load was cancelled.", "CANCELLED", "LOAD_MODEL");
    this.pendingRequests.forEach((request) => request.reject(error));
    this.pendingRequests.clear();
    this.publishStatus({
      state: "cancelled",
      message: error.message,
      modelLoaded: false,
      modelId: null
    });
    return true;
  }

  async generate(messages, { onToken = () => {}, maxTokens = 1024 } = {}) {
    if (!this.modelLoaded) {
      throw new RuntimeError("Load a model before sending a message.", "MODEL_NOT_LOADED", "GENERATE");
    }
    if (this.activeGenerationId) {
      throw new RuntimeError("A response is already being generated.", "GENERATION_IN_PROGRESS", "GENERATE");
    }
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new TypeError("At least one chat message is required.");
    }

    const requestId = createRequestId();
    this.activeGenerationId = requestId;
    try {
      return await this.request("GENERATE", { messages, maxTokens }, { onToken }, requestId);
    } finally {
      if (this.activeGenerationId === requestId) this.activeGenerationId = null;
    }
  }

  abortGeneration() {
    if (!this.worker || !this.activeGenerationId) return false;
    this.worker.postMessage({ type: "ABORT", requestId: this.activeGenerationId });
    this.publishStatus({
      state: "stopping-generation",
      message: "Stopping generation…",
      modelLoaded: this.modelLoaded,
      modelId: this.modelId
    });
    return true;
  }

  async unload() {
    if (!this.worker || !this.modelLoaded) return;
    if (this.activeGenerationId) {
      throw new RuntimeError("Stop generation before unloading the model.", "BUSY", "UNLOAD");
    }
    if (this.isUnloading) throw new RuntimeError("The model is already being unloaded.", "BUSY", "UNLOAD");
    this.isUnloading = true;
    try {
      await this.request("UNLOAD");
    } finally {
      this.isUnloading = false;
    }
  }

  async getCachedModelStatus(modelId) {
    if (typeof modelId !== "string" || !modelId) throw new TypeError("A model ID is required.");
    this.createWorker();
    return this.request("CACHE_STATUS", { modelId });
  }

  async removeCachedModel(modelId) {
    if (this.modelLoaded && this.modelId === modelId) {
      throw new RuntimeError("Unload this model before removing its cached files.", "MODEL_LOADED", "CACHE_REMOVE");
    }
    this.createWorker();
    return this.request("CACHE_REMOVE", { modelId });
  }

  createWorker() {
    if (this.worker) return;
    if (typeof Worker !== "function") {
      throw new RuntimeError("Web Workers are unavailable in this browser.", "WORKER_UNAVAILABLE", "INITIALIZE");
    }

    try {
      this.worker = new Worker(new URL("./inference-worker.js", import.meta.url), { type: "module" });
    } catch (error) {
      throw new RuntimeError(
        `The inference worker could not be started: ${error instanceof Error ? error.message : String(error)}`,
        "WORKER_FAILURE",
        "INITIALIZE"
      );
    }
    this.worker.addEventListener("message", (event) => this.handleMessage(event.data));
    this.worker.addEventListener("error", (event) => {
      event.preventDefault();
      this.failWorker(event.message || "The inference worker stopped unexpectedly.");
    });
    this.worker.addEventListener("messageerror", () => {
      this.failWorker("The inference worker returned a message that could not be read.");
    });
  }

  request(type, payload = {}, handlers = {}, requestId = createRequestId()) {
    if (!this.worker) throw new RuntimeError("The inference worker is not running.", "WORKER_FAILURE", type);
    return new Promise((resolve, reject) => {
      this.pendingRequests.set(requestId, { resolve, reject, handlers, operation: type });
      try {
        this.worker.postMessage({ type, requestId, ...payload });
      } catch (error) {
        this.pendingRequests.delete(requestId);
        reject(new RuntimeError(
          `The ${type.toLowerCase()} request could not be sent to the inference worker.`,
          "WORKER_FAILURE",
          type
        ));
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

    if (message.type === "STATUS") {
      const cacheOperation = ["cache-status-ready", "cache-removed"].includes(message.status);
      if (!cacheOperation) this.updateRuntimeState(message);
      pending?.handlers.onProgress?.(message);
      if (message.complete && pending) {
        this.pendingRequests.delete(message.requestId);
        pending.resolve({
          status: message.status,
          modelId: message.modelId ?? this.modelId,
          ...(pending.cacheStatus ? { cached: pending.cacheStatus.cached } : {})
        });
      }
      return;
    }

    if (message.type === "CACHE_STATUS") {
      if (pending) pending.cacheStatus = message;
      pending?.handlers.onCacheStatus?.(message);
      return;
    }

    if (message.type === "ERROR") {
      const error = new RuntimeError(
        message.message || "The local AI operation failed.",
        message.code || "RUNTIME_ERROR",
        message.operation || pending?.operation || ""
      );
      if (message.operation === "LOAD_MODEL") {
        this.modelLoaded = false;
        this.modelId = null;
      }
      if (message.code === "MODEL_DISPOSED") {
        this.worker?.terminate();
        this.worker = null;
        this.runtimeReady = false;
        this.modelLoaded = false;
        this.modelId = null;
      }
      if (!["CACHE_STATUS", "CACHE_REMOVE"].includes(error.operation)) {
        this.publishStatus({
          state: "error",
          message: error.message,
          errorCode: error.code,
          modelLoaded: this.modelLoaded,
          modelId: this.modelId
        });
      }
      if (pending) {
        this.pendingRequests.delete(message.requestId);
        pending.reject(error);
      }
    }
  }

  updateRuntimeState(message) {
    if (message.status === "runtime-ready" || message.status === "model-ready") this.runtimeReady = true;
    if (message.status === "model-ready") {
      this.modelLoaded = true;
      this.modelId = message.modelId ?? this.modelId;
    } else if (["loading-model", "runtime-ready", "unloaded"].includes(message.status)) {
      this.modelLoaded = false;
      if (message.status !== "loading-model") this.modelId = null;
    } else if (message.status === "generation-cancelled") {
      this.modelLoaded = true;
    }

    this.publishStatus({
      state: message.status,
      message: message.message || message.status,
      progress: Number.isFinite(message.progress) ? message.progress : null,
      modelLoaded: this.modelLoaded,
      modelId: message.modelId ?? this.modelId
    });
  }

  publishStatus(status) {
    this.status = { ...this.status, ...status };
    this.onStatus(this.status);
  }

  failWorker(message) {
    this.worker?.terminate();
    this.worker = null;
    this.runtimeReady = false;
    this.modelLoaded = false;
    this.modelId = null;
    const error = new RuntimeError(message, "WORKER_FAILURE", "WORKER");
    this.publishStatus({
      state: "error",
      message: error.message,
      errorCode: error.code,
      modelLoaded: false,
      modelId: null
    });
    this.pendingRequests.forEach((request) => request.reject(error));
    this.pendingRequests.clear();
  }
}
