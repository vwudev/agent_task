import { APP_CONFIG } from "./config.js";
import { initializeEvents } from "./events.js";
import { initializeRouter } from "./router.js";
import { chatController } from "./Chat/chat-controller.js";
import { detectDeviceCapabilities, formatBytes } from "./AI/device-capability.js";
import { LocalAIRuntime } from "./AI/runtime.js";
import { GGUFLocalRuntime } from "./AI/gguf-runtime.js";
import { ModelCatalog } from "./AI/model-catalog.js";
import { LocalDatabase } from "./Storage/local-database.js";

const state = {
  theme: window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light",
  capabilitiesChecked: false,
  loadingModel: false,
  activeRuntime: null,
  hfRepository: null,
  selectedWebLLMModel: null,
  catalogModels: [],
  saveTimer: null
};

const elements = {
  settingsDialog: document.querySelector("#settingsDialog"),
  themeButton: document.querySelector("#themeButton"),
  checkCapabilitiesButton: document.querySelector("#checkCapabilitiesButton"),
  capabilityWarnings: document.querySelector("#capabilityWarnings"),
  adapterDetails: document.querySelector("#adapterDetails"),
  modelButtonLabel: document.querySelector("#modelButtonLabel"),
  modelIndicator: document.querySelector(".model-indicator"),
  modelPanelTitle: document.querySelector("#modelPanelTitle"),
  modelStatus: document.querySelector("#modelStatus"),
  modelProgress: document.querySelector("#modelProgress"),
  loadModelButton: document.querySelector("#loadModelButton"),
  unloadModelButton: document.querySelector("#unloadModelButton"),
  cancelModelLoadButton: document.querySelector("#cancelModelLoadButton"),
  deleteWebllmCacheButton: document.querySelector("#deleteWebllmCacheButton"),
  composerCaption: document.querySelector("#composerCaption"),
  networkIndicator: document.querySelector("#networkIndicator"),
  networkIndicatorLabel: document.querySelector("#networkIndicatorLabel"),
  appNotification: document.querySelector("#appNotification"),
  localStorageStatus: document.querySelector("#localStorageStatus"),
  settingsStorageUsage: document.querySelector("#settingsStorageUsage"),
  settingsStorageQuota: document.querySelector("#settingsStorageQuota"),
  exportConversationsButton: document.querySelector("#exportConversationsButton"),
  importConversationsButton: document.querySelector("#importConversationsButton"),
  importConversationsInput: document.querySelector("#importConversationsInput"),
  requestPersistentStorageButton: document.querySelector("#requestPersistentStorageButton"),
  clearLocalDataButton: document.querySelector("#clearLocalDataButton"),
  modelSearchInput: document.querySelector("#modelSearchInput"),
  webllmModelSelect: document.querySelector("#webllmModelSelect"),
  modelDescription: document.querySelector("#modelDescription"),
  ggufFilesInput: document.querySelector("#ggufFilesInput"),
  loadLocalGgufButton: document.querySelector("#loadLocalGgufButton"),
  huggingFaceModelForm: document.querySelector("#huggingFaceModelForm"),
  huggingFaceRepoInput: document.querySelector("#huggingFaceRepoInput"),
  findHuggingFaceModelButton: document.querySelector("#findHuggingFaceModelButton"),
  huggingFaceModelStatus: document.querySelector("#huggingFaceModelStatus"),
  huggingFaceFileLabel: document.querySelector("#huggingFaceFileLabel"),
  huggingFaceGgufSelect: document.querySelector("#huggingFaceGgufSelect"),
  loadHuggingFaceModelButton: document.querySelector("#loadHuggingFaceModelButton"),
  refreshModelCacheButton: document.querySelector("#refreshModelCacheButton"),
  cachedModelList: document.querySelector("#cachedModelList")
};

function setTheme(theme) {
  state.theme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = state.theme;
  document.querySelector('meta[name="theme-color"]').content =
    state.theme === "dark" ? "#171a1d" : "#f6f7f8";
  elements.themeButton.setAttribute(
    "aria-label",
    state.theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
  );
  elements.themeButton.title = state.theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  document.querySelectorAll("[data-theme-choice]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.themeChoice === state.theme));
  });
  if (typeof localDatabase !== "undefined") {
    localDatabase.putSetting("theme", state.theme).catch(() => {});
  }
}

function handleRoute(route) {
  if (route === "settings" && !elements.settingsDialog.open) {
    elements.settingsDialog.showModal();
  } else if (route !== "settings" && elements.settingsDialog.open) {
    elements.settingsDialog.close();
  }
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register(APP_CONFIG.serviceWorkerPath, { scope: "./" })
    .then((registration) => {
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) {
            showNotification("A new VwuAI release is ready. Reload to update.");
          }
        });
      });
    })
    .catch((error) => {
      console.error("Service worker registration failed:", error);
      showNotification("Offline application support could not be enabled.");
    });
}

function renderInferenceReadiness() {
  if (!state.capabilitiesChecked) return;
  const activeRuntime = state.activeRuntime;
  const runtimeStatus = activeRuntime?.status ?? runtime.status;
  if (activeRuntime?.modelLoaded) {
    setCapabilityValue("inferenceStatus", "Ready — model loaded for on-device inference", "available");
  } else if (runtimeStatus.state === "error") {
    setCapabilityValue("inferenceStatus", `Not ready — ${runtimeStatus.message}`, "limited");
  } else {
    setCapabilityValue("inferenceStatus", "Not ready — load a model from the model manager", "limited");
  }
}

function renderRuntimeStatus(status) {
  elements.modelStatus.textContent = status.message;
  elements.modelIndicator.dataset.state = status.modelLoaded
    ? "ready"
    : status.state === "error"
      ? "error"
      : "idle";
  const activeModel = status.modelId
    ? state.catalogModels.find((model) => model.id === status.modelId)
    : null;
  elements.modelButtonLabel.textContent = activeModel?.name
    ?? (status.modelLoaded ? status.modelId?.replace(/^(?:local|hf):/, "") : state.selectedWebLLMModel?.name)
    ?? "Choose model";
  elements.loadModelButton.hidden = status.modelLoaded;
  elements.unloadModelButton.hidden = !status.modelLoaded;
  const loading = state.loadingModel || [
    "initializing",
    "loading-model",
    "initializing-gguf-runtime",
    "downloading-gguf",
    "loading-gguf"
  ].includes(status.state);
  const canCancel = state.activeRuntime === runtime
    ? status.state === "loading-model"
    : ["downloading-gguf", "generating"].includes(status.state);
  elements.loadModelButton.disabled = loading || ["generating", "unloading"].includes(status.state);
  elements.unloadModelButton.disabled = ["generating", "stopping-generation", "unloading"].includes(status.state);
  elements.cancelModelLoadButton.hidden = !canCancel;
  elements.cancelModelLoadButton.disabled = !canCancel;
  elements.deleteWebllmCacheButton.hidden = !status.modelLoaded || state.activeRuntime !== runtime;
  elements.deleteWebllmCacheButton.textContent = status.modelLoaded
    ? "Unload and remove WebLLM cache"
    : "Remove cached model";

  if (["loading-model", "downloading-gguf"].includes(status.state)) {
    elements.modelProgress.hidden = false;
    if (Number.isFinite(status.progress)) elements.modelProgress.value = status.progress;
    else elements.modelProgress.removeAttribute("value");
  } else {
    elements.modelProgress.hidden = true;
    elements.modelProgress.value = 0;
  }

  if (status.modelLoaded) {
    elements.composerCaption.textContent = status.state === "generating" || status.state === "stopping-generation"
      ? "Generating locally. Use Stop to cancel."
      : "The model and conversation processing stay in this browser. Messages are kept for this page session.";
  } else if (status.state === "error") {
    elements.composerCaption.textContent = "The model is not ready. Review the model status above and try again.";
  } else {
    elements.composerCaption.textContent = "Load the local model from the model menu before sending. Messages stay in this page session.";
  }

  chatController.updateRuntimeControls();
  renderInferenceReadiness();
}

const runtime = new LocalAIRuntime({
  onStatus: (status) => {
    if (state.activeRuntime === runtime) renderRuntimeStatus(status);
  }
});
const modelCatalog = new ModelCatalog();
const ggufRuntime = new GGUFLocalRuntime({
  onStatus: (status) => {
    if (state.activeRuntime === ggufRuntime) renderRuntimeStatus(status);
  },
  onCachedModels: renderGGUFCachedModels
});

function setCapabilityValue(id, text, state = "neutral") {
  const element = document.querySelector(`#${id}`);
  element.textContent = text;
  element.dataset.state = state;
}

function renderCapabilities(capabilities) {
  const { webGPU, storage, compatibility } = capabilities;
  const webGPUStatus = webGPU.status === "requires-secure-context"
    ? "Requires secure context"
    : webGPU.apiSupported
      ? "API supported"
      : webGPU.status === "error"
        ? "Check failed"
        : "Unavailable";
  const adapterStatus = webGPU.adapterAvailable === true
    ? "Available"
    : webGPU.adapterAvailable === false
      ? "Not available"
      : webGPU.status === "requires-secure-context"
        ? "Not checked — secure context required"
        : webGPU.status === "error"
          ? "Check failed"
          : "Unavailable";
  const webGPUState = webGPU.status === "requires-secure-context" || webGPU.status === "error" || !webGPU.apiSupported
    ? "unavailable"
    : "available";

  setCapabilityValue("compatibilityStatus", compatibility.label, compatibility.status);
  setCapabilityValue("secureContextStatus", capabilities.secureContext ? "Secure" : "Not secure", capabilities.secureContext ? "available" : "unavailable");
  setCapabilityValue("webGPUStatus", webGPUStatus, webGPUState);
  setCapabilityValue("gpuAdapterStatus", adapterStatus, webGPU.adapterAvailable ? "available" : "unavailable");
  setCapabilityValue("workerStatus", capabilities.workerSupported ? "Available" : "Unavailable", capabilities.workerSupported ? "available" : "unavailable");
  setCapabilityValue("indexedDBStatus", capabilities.indexedDBSupported ? "Available" : "Unavailable", capabilities.indexedDBSupported ? "available" : "unavailable");
  setCapabilityValue("storageApiStatus", storage.supported ? "Available" : "Unavailable", storage.supported ? "available" : "unavailable");

  const opfsStatus = {
    available: "Available",
    unsupported: "Unsupported",
    "requires-secure-context": "Requires secure context",
    unavailable: "Unavailable",
    error: "Check failed"
  }[storage.opfs.status] ?? "Unavailable";
  setCapabilityValue("opfsStatus", opfsStatus, storage.opfs.status === "available" ? "available" : "unavailable");
  setCapabilityValue("storageUsage", storage.estimateStatus === "available" || storage.estimateStatus === "partial"
    ? formatBytes(storage.usageBytes)
    : "Unavailable");
  setCapabilityValue("storageQuota", storage.estimateStatus === "available" || storage.estimateStatus === "partial"
    ? formatBytes(storage.quotaBytes)
    : "Unavailable");
  if (webGPU.adapterInfo) {
    const labels = { vendor: "Vendor", architecture: "Architecture", device: "Device", description: "Description" };
    elements.adapterDetails.textContent = `Adapter details provided by the browser: ${Object.entries(webGPU.adapterInfo)
      .map(([key, value]) => `${labels[key]}: ${value}`)
      .join(" · ")}`;
  } else {
    elements.adapterDetails.textContent = webGPU.adapterAvailable
      ? "The browser did not expose adapter details."
      : "No adapter details are available.";
  }
  elements.adapterDetails.hidden = false;

  elements.capabilityWarnings.replaceChildren();
  const warnings = compatibility.warnings.length
    ? compatibility.warnings
    : ["Browser capabilities were detected; this does not guarantee a model will fit or run."];
  warnings.forEach((warning) => {
    const item = document.createElement("li");
    item.textContent = warning;
    elements.capabilityWarnings.append(item);
  });
  state.capabilitiesChecked = true;
  renderInferenceReadiness();
}

async function checkDeviceCapabilities() {
  elements.checkCapabilitiesButton.disabled = true;
  elements.checkCapabilitiesButton.textContent = "Checking…";
  elements.capabilityWarnings.replaceChildren();
  const progress = document.createElement("li");
  progress.textContent = "Checking browser APIs and requesting a GPU adapter…";
  elements.capabilityWarnings.append(progress);

  try {
    const capabilities = await detectDeviceCapabilities();
    renderCapabilities(capabilities);
  } catch (error) {
    console.error("Device capability detection failed:", error);
    [
      "compatibilityStatus",
      "secureContextStatus",
      "webGPUStatus",
      "gpuAdapterStatus",
      "workerStatus",
      "indexedDBStatus",
      "storageApiStatus",
      "opfsStatus",
      "storageUsage",
      "storageQuota",
      "inferenceStatus"
    ].forEach((id) => setCapabilityValue(id, "Check failed", "error"));
    elements.capabilityWarnings.replaceChildren();
    const warning = document.createElement("li");
    warning.textContent = "The browser capability check could not be completed. Try again later.";
    elements.capabilityWarnings.append(warning);
  } finally {
    elements.checkCapabilitiesButton.disabled = false;
    elements.checkCapabilitiesButton.textContent = "Check again";
  }
}

function renderWebLLMModels(models) {
  const selectedId = state.selectedWebLLMModel?.id ?? elements.webllmModelSelect.value;
  elements.webllmModelSelect.replaceChildren();
  models.forEach((model) => {
    const option = document.createElement("option");
    option.value = model.id;
    option.textContent = model.name;
    elements.webllmModelSelect.append(option);
  });
  if (models.some((model) => model.id === selectedId)) {
    elements.webllmModelSelect.value = selectedId;
  }
  state.selectedWebLLMModel = models.find((model) => model.id === elements.webllmModelSelect.value) ?? models[0] ?? null;
  renderSelectedModelDetails();
}

function renderSelectedModelDetails() {
  const model = state.selectedWebLLMModel;
  if (!model) {
    elements.modelDescription.textContent = "No verified WebLLM models matched that search.";
    elements.loadModelButton.disabled = true;
    return;
  }
  const size = model.estimatedDownloadSizeBytes === null
    ? "Download size not verified"
    : `Estimated download ${formatBytes(model.estimatedDownloadSizeBytes)}`;
  const vram = model.estimatedVramMb === null
    ? "VRAM estimate not published"
    : `Published VRAM estimate ${model.estimatedVramMb} MB`;
  elements.modelDescription.textContent = `${model.description} ${size}. ${vram}.`;
  elements.loadModelButton.disabled = false;
}

async function loadModelCatalog(query = "") {
  try {
    const catalog = await modelCatalog.load();
    state.catalogModels = catalog.models;
    const models = await modelCatalog.search(query);
    renderWebLLMModels(models);
    if (!models.length) elements.modelStatus.textContent = "No verified models match this search.";
  } catch (error) {
    elements.modelStatus.textContent = error instanceof Error ? error.message : "The model catalog could not be loaded.";
    elements.loadModelButton.disabled = true;
  }
}

async function activateRuntime(nextRuntime) {
  if (state.activeRuntime === nextRuntime) {
    chatController.setRuntime(nextRuntime);
    return;
  }
  const previousRuntime = state.activeRuntime;
  if (previousRuntime?.modelLoaded) {
    await previousRuntime.unload();
    markRuntimeCacheInactive(previousRuntime);
  }
  state.activeRuntime = nextRuntime;
  chatController.setRuntime(nextRuntime);
  renderRuntimeStatus(nextRuntime.status);
}

function markRuntimeCacheInactive(targetRuntime) {
  const cache = targetRuntime === runtime ? state.webllmCache : state.ggufCache;
  cache?.forEach((entry) => {
    entry.active = false;
  });
  renderModelCache();
}

function displayOperationError(error, operation) {
  const message = error instanceof Error ? error.message : "The model operation failed.";
  elements.modelStatus.textContent = message;
  if (operation === "find") elements.huggingFaceModelStatus.textContent = message;
}

async function loadSelectedWebLLMModel() {
  if (!state.selectedWebLLMModel) return;
  state.loadingModel = true;
  try {
    await activateRuntime(runtime);
    const model = await modelCatalog.getVerifiedModel(state.selectedWebLLMModel.id);
    await runtime.loadModel(model.id);
  } catch (error) {
    displayOperationError(error);
    runtime.publishStatus({
      state: error?.code === "CANCELLED" ? "cancelled" : "error",
      message: error instanceof Error ? error.message : "The local model could not be loaded.",
      errorCode: error?.code || "MODEL_INITIALIZATION_FAILED",
      modelLoaded: runtime.modelLoaded,
      modelId: runtime.modelId
    });
  } finally {
    state.loadingModel = false;
    renderRuntimeStatus(runtime.status);
  }
}

async function loadLocalGGUF() {
  const files = elements.ggufFilesInput.files;
  if (!files?.length) {
    elements.modelStatus.textContent = "Choose one GGUF file or a complete numbered shard set first.";
    return;
  }
  state.loadingModel = true;
  try {
    await activateRuntime(ggufRuntime);
    if (ggufRuntime.modelLoaded) await ggufRuntime.unload();
    await ggufRuntime.loadLocalFiles(files);
  } catch (error) {
    displayOperationError(error);
  } finally {
    state.loadingModel = false;
    renderRuntimeStatus(ggufRuntime.status);
  }
}

async function findHuggingFaceGGUF(event) {
  event.preventDefault();
  state.hfRepository = null;
  elements.huggingFaceGgufSelect.hidden = true;
  elements.huggingFaceFileLabel.hidden = true;
  elements.loadHuggingFaceModelButton.hidden = true;
  elements.findHuggingFaceModelButton.disabled = true;
  elements.huggingFaceModelStatus.textContent = "Checking the public repository and its GGUF files…";
  try {
    const repository = await modelCatalog.findHuggingFaceGGUFRepository(elements.huggingFaceRepoInput.value);
    state.hfRepository = repository;
    elements.huggingFaceGgufSelect.replaceChildren();
    repository.files.forEach((file) => {
      const option = document.createElement("option");
      option.value = file;
      option.textContent = file;
      elements.huggingFaceGgufSelect.append(option);
    });
    elements.huggingFaceFileLabel.hidden = false;
    elements.huggingFaceGgufSelect.hidden = false;
    elements.loadHuggingFaceModelButton.hidden = false;
    elements.huggingFaceModelStatus.textContent =
      `Found ${repository.files.length} GGUF file${repository.files.length === 1 ? "" : "s"} in ${repository.repository}. Runtime compatibility is checked when loading.`;
  } catch (error) {
    displayOperationError(error, "find");
  } finally {
    elements.findHuggingFaceModelButton.disabled = false;
  }
}

async function loadHuggingFaceGGUF() {
  if (!state.hfRepository || !elements.huggingFaceGgufSelect.value) return;
  state.loadingModel = true;
  try {
    await activateRuntime(ggufRuntime);
    if (ggufRuntime.modelLoaded) await ggufRuntime.unload();
    await ggufRuntime.loadHuggingFaceModel({
      ...state.hfRepository,
      file: elements.huggingFaceGgufSelect.value
    });
  } catch (error) {
    displayOperationError(error);
    elements.huggingFaceModelStatus.textContent = error instanceof Error
      ? error.message
      : "The Hugging Face GGUF could not be loaded.";
  } finally {
    state.loadingModel = false;
    renderRuntimeStatus(ggufRuntime.status);
  }
}

async function unloadActiveModel() {
  const activeRuntime = state.activeRuntime;
  if (!activeRuntime) return;
  try {
    await activeRuntime.unload();
    markRuntimeCacheInactive(activeRuntime);
  } catch (error) {
    displayOperationError(error);
  } finally {
    renderRuntimeStatus(activeRuntime.status);
  }
}

async function cancelModelLoad() {
  try {
    if (state.activeRuntime === runtime) {
      runtime.cancelModelLoad();
    } else if (state.activeRuntime === ggufRuntime) {
      ggufRuntime.abort();
    }
  } catch (error) {
    displayOperationError(error);
  }
}

function renderModelCache() {
  const items = [...(state.webllmCache ?? []), ...(state.ggufCache ?? [])];
  elements.cachedModelList.replaceChildren();
  if (!items.length && !(state.cacheErrors?.length)) {
    const empty = document.createElement("li");
    empty.textContent = "No cached models were found.";
    elements.cachedModelList.append(empty);
  }
  items.forEach((entry) => {
    const item = document.createElement("li");
    item.className = "cached-model-item";
    const name = document.createElement("span");
    name.className = "cached-model-name";
    name.textContent = `${entry.name}${Number.isFinite(entry.size) ? ` · ${formatBytes(entry.size)}` : ""}`;
    item.append(name);
    if (entry.remove) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "cached-model-remove";
      remove.textContent = "Remove";
      remove.disabled = entry.active;
      remove.title = entry.active ? "Unload the active model before removing it" : "Remove cached model files";
      remove.addEventListener("click", () => removeCachedModel(entry));
      item.append(remove);
    }
    elements.cachedModelList.append(item);
  });
  (state.cacheErrors ?? []).forEach((message) => {
    const error = document.createElement("li");
    error.textContent = message;
    elements.cachedModelList.append(error);
  });
}

function renderGGUFCachedModels(models = []) {
  state.ggufCache = models
    .filter((model) => model.status !== "deleted")
    .map((model) => ({
      kind: "gguf",
      id: model.url,
      name: model.url,
      size: model.size,
      active: state.activeRuntime === ggufRuntime && model.active,
      remove: true
    }));
  renderModelCache();
}

async function refreshModelCache() {
  elements.refreshModelCacheButton.disabled = true;
  elements.cachedModelList.replaceChildren();
  const loading = document.createElement("li");
  loading.textContent = "Checking browser model caches…";
  elements.cachedModelList.append(loading);
  const errors = [];
  state.webllmCache = [];
  try {
    const catalog = await modelCatalog.load();
    state.catalogModels = catalog.models;
    const webllmCache = [];
    for (const model of catalog.models) {
      try {
        const cacheStatus = await runtime.getCachedModelStatus(model.id);
        if (cacheStatus.cached) {
          webllmCache.push({
            kind: "webllm",
            id: model.id,
            name: model.name,
            active: state.activeRuntime === runtime && runtime.modelLoaded && runtime.modelId === model.id,
            remove: true
          });
        }
      } catch (error) {
        errors.push(`WebLLM cache: ${error instanceof Error ? error.message : "Could not inspect cache."}`);
        break;
      }
    }
    state.webllmCache = webllmCache;
  } catch (error) {
    errors.push(`WebLLM catalog: ${error instanceof Error ? error.message : "Could not load catalog."}`);
  }
  try {
    await ggufRuntime.listCachedModels();
  } catch (error) {
    errors.push(`GGUF cache: ${error instanceof Error ? error.message : "Could not inspect cache."}`);
  }
  state.cacheErrors = errors;
  renderModelCache();
  elements.refreshModelCacheButton.disabled = false;
}

async function removeCachedModel(entry) {
  try {
    if (entry.active && entry.kind === "gguf") await ggufRuntime.unload();
    if (entry.kind === "webllm") {
      if (runtime.modelLoaded && runtime.modelId === entry.id) await runtime.unload();
      await runtime.removeCachedModel(entry.id);
    } else {
      await ggufRuntime.removeCachedModel(entry.id);
    }
    await refreshModelCache();
  } catch (error) {
    displayOperationError(error);
  }
}

async function removeActiveWebLLMCache() {
  const modelId = runtime.modelId;
  if (!modelId) return;
  try {
    if (runtime.modelLoaded) await runtime.unload();
    await runtime.removeCachedModel(modelId);
    await refreshModelCache();
  } catch (error) {
    displayOperationError(error);
  }
}

const localDatabase = new LocalDatabase();

function showNotification(message) {
  elements.appNotification.textContent = message;
  elements.appNotification.hidden = false;
  window.clearTimeout(showNotification.timer);
  showNotification.timer = window.setTimeout(() => {
    elements.appNotification.hidden = true;
  }, 4200);
}

function updateNetworkStatus(notify = true) {
  const online = navigator.onLine !== false;
  elements.networkIndicator.dataset.online = String(online);
  elements.networkIndicatorLabel.textContent = online ? "Online" : "Offline";
  if (!online && notify) showNotification("Offline — saved conversations remain available. Model downloads require a network.");
  else if (online && notify) showNotification("Back online.");
}

async function refreshStorageEstimate() {
  if (!navigator.storage?.estimate) {
    elements.settingsStorageUsage.textContent = "Unavailable";
    elements.settingsStorageQuota.textContent = "Unavailable";
    return;
  }
  try {
    const estimate = await navigator.storage.estimate();
    const usage = Number.isFinite(estimate?.usage) && estimate.usage >= 0 ? estimate.usage : null;
    const quota = Number.isFinite(estimate?.quota) && estimate.quota >= 0 ? estimate.quota : null;
    elements.settingsStorageUsage.textContent = usage === null ? "Unavailable" : formatBytes(usage);
    elements.settingsStorageQuota.textContent = quota === null ? "Unavailable" : formatBytes(quota);
  } catch {
    elements.settingsStorageUsage.textContent = "Unavailable";
    elements.settingsStorageQuota.textContent = "Unavailable";
  }
}

async function persistManagerState(manager = chatController.manager) {
  const activeConversationId = manager.activeConversationId;
  await localDatabase.putSetting("activeConversationId", activeConversationId);
  await localDatabase.putSetting("theme", state.theme);
  await localDatabase.putSetting("selectedModel", state.selectedWebLLMModel?.id || null);
  await localDatabase.replaceConversations(manager.conversations);
  await refreshStorageEstimate();
}

async function initializeLocalPersistence() {
  try {
    const [conversations, activeConversationId, savedTheme, savedModelId] = await Promise.all([
      localDatabase.getConversations(),
      localDatabase.getSetting("activeConversationId"),
      localDatabase.getSetting("theme"),
      localDatabase.getSetting("selectedModel")
    ]);
    chatController.manager.restore(conversations, activeConversationId);
    if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
    if (typeof savedModelId === "string") {
      state.selectedWebLLMModel = state.catalogModels.find((model) => model.id === savedModelId) ?? null;
    }
    chatController.render();
    elements.localStorageStatus.textContent = conversations.length
      ? `${conversations.length} conversation${conversations.length === 1 ? "" : "s"} restored from this device.`
      : "No saved conversations. New conversations will be saved automatically.";
  } catch (error) {
    elements.localStorageStatus.textContent = "Local conversation storage could not be opened.";
    showNotification(error instanceof Error ? error.message : "IndexedDB storage is unavailable.");
  }
  chatController.manager.setChangeHandler(() => {
    window.clearTimeout(state.saveTimer);
    state.saveTimer = window.setTimeout(async () => {
      try {
        await persistManagerState();
        elements.localStorageStatus.textContent = "Conversations saved locally on this device.";
      } catch (error) {
        elements.localStorageStatus.textContent = "A conversation could not be saved locally.";
        showNotification(error instanceof Error ? error.message : "Conversation save failed.");
      }
    }, 180);
  });
}

async function exportConversations() {
  try {
    const conversations = await localDatabase.getConversations();
    const exportDocument = {
      format: "vwuai-conversations",
      version: 1,
      exportedAt: new Date().toISOString(),
      conversations
    };
    const blob = new Blob([JSON.stringify(exportDocument, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `vwuai-conversations-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showNotification("Conversation export created.");
  } catch (error) {
    showNotification(error instanceof Error ? error.message : "Conversation export failed.");
  }
}

function validateImportRecord(documentObject) {
  if (documentObject?.format !== "vwuai-conversations" || documentObject.version !== 1) {
    throw new Error("This is not a supported VwuAI conversation export.");
  }
  if (!Array.isArray(documentObject.conversations) || documentObject.conversations.length > 500) {
    throw new Error("The import contains an unsupported conversation list.");
  }
  const seenIds = new Set();
  const validated = documentObject.conversations.map((conversation) => {
    if (!conversation || typeof conversation.id !== "string" || !conversation.id || conversation.id.length > 200) {
      throw new Error("An imported conversation has an invalid ID.");
    }
    if (seenIds.has(conversation.id)) throw new Error("The import contains duplicate conversation IDs.");
    seenIds.add(conversation.id);
    if (typeof conversation.title !== "string" || conversation.title.length > 80) {
      throw new Error("An imported conversation has an invalid title.");
    }
    if (!Array.isArray(conversation.messages) || conversation.messages.length > 5000) {
      throw new Error("An imported conversation has an invalid message list.");
    }
    const seenMessageIds = new Set();
    const messages = conversation.messages.map((message) => {
      if (!message || typeof message.id !== "string" || !message.id || message.id.length > 200) {
        throw new Error("An imported message has an invalid ID.");
      }
      if (seenMessageIds.has(message.id)) throw new Error("The import contains duplicate message IDs.");
      seenMessageIds.add(message.id);
      if (message.role !== "user" && message.role !== "assistant") {
        throw new Error("An imported message has an invalid role.");
      }
      if (typeof message.content !== "string" || message.content.length > 4000) {
        throw new Error("An imported message has invalid content.");
      }
      if (!["complete", "streaming", "error", "cancelled"].includes(message.status)) {
        throw new Error("An imported message has an invalid status.");
      }
      if (typeof message.timestamp !== "string" || Number.isNaN(new Date(message.timestamp).getTime())) {
        throw new Error("An imported message has an invalid timestamp.");
      }
      return {
        id: message.id,
        role: message.role,
        content: message.content,
        timestamp: message.timestamp,
        status: message.status === "streaming" ? "cancelled" : message.status,
        errorMessage: typeof message.errorMessage === "string" ? message.errorMessage.slice(0, 4000) : ""
      };
    });
    return {
      id: conversation.id,
      title: conversation.title,
      createdAt: typeof conversation.createdAt === "string" ? conversation.createdAt : new Date().toISOString(),
      updatedAt: typeof conversation.updatedAt === "string" ? conversation.updatedAt : new Date().toISOString(),
      messages
    };
  });
  return validated;
}

async function importConversations(file) {
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) {
    showNotification("The import file is too large.");
    return;
  }
  try {
    const documentObject = JSON.parse(await file.text());
    const conversations = validateImportRecord(documentObject);
    if (!window.confirm(`Import ${conversations.length} conversation${conversations.length === 1 ? "" : "s"}? Existing conversations with matching IDs will be replaced.`)) return;
    await localDatabase.open();
    for (const conversation of conversations) await localDatabase.saveConversation(conversation);
    const restored = await localDatabase.getConversations();
    chatController.manager.restore(restored, chatController.manager.activeConversationId);
    chatController.render();
    await persistManagerState();
    showNotification("Conversation import complete.");
  } catch (error) {
    showNotification(error instanceof SyntaxError
      ? "The selected file is not valid JSON."
      : error instanceof Error ? error.message : "Conversation import failed.");
  } finally {
    elements.importConversationsInput.value = "";
  }
}

async function requestPersistentStorage() {
  if (!navigator.storage?.persist) {
    showNotification("Persistent storage is not supported by this browser.");
    return;
  }
  try {
    const persisted = await navigator.storage.persist();
    showNotification(persisted ? "Persistent storage permission granted." : "Persistent storage permission was not granted.");
  } catch {
    showNotification("Persistent storage could not be requested.");
  }
}

async function clearLocalConversations() {
  if (!window.confirm("Delete all saved conversations from this browser? Export first if you need a backup.")) return;
  try {
    await localDatabase.clearConversations();
    chatController.manager.restore([], null);
    chatController.render();
    await refreshStorageEstimate();
    showNotification("Saved conversations cleared.");
  } catch (error) {
    showNotification(error instanceof Error ? error.message : "Local conversations could not be cleared.");
  }
}

initializeEvents({
  onToggleTheme: () => setTheme(state.theme === "dark" ? "light" : "dark"),
  onSetTheme: setTheme
});
state.activeRuntime = runtime;
chatController.initialize().setRuntime(state.activeRuntime);
elements.exportConversationsButton.addEventListener("click", exportConversations);
elements.importConversationsButton.addEventListener("click", () => elements.importConversationsInput.click());
elements.importConversationsInput.addEventListener("change", () => importConversations(elements.importConversationsInput.files?.[0]));
elements.requestPersistentStorageButton.addEventListener("click", requestPersistentStorage);
elements.clearLocalDataButton.addEventListener("click", clearLocalConversations);
window.addEventListener("online", updateNetworkStatus);
window.addEventListener("offline", updateNetworkStatus);
elements.loadModelButton.addEventListener("click", loadSelectedWebLLMModel);
elements.unloadModelButton.addEventListener("click", unloadActiveModel);
elements.cancelModelLoadButton.addEventListener("click", cancelModelLoad);
elements.deleteWebllmCacheButton.addEventListener("click", removeActiveWebLLMCache);
elements.loadLocalGgufButton.addEventListener("click", loadLocalGGUF);
elements.huggingFaceModelForm.addEventListener("submit", findHuggingFaceGGUF);
elements.loadHuggingFaceModelButton.addEventListener("click", loadHuggingFaceGGUF);
elements.refreshModelCacheButton.addEventListener("click", refreshModelCache);
elements.modelSearchInput.addEventListener("input", () => loadModelCatalog(elements.modelSearchInput.value));
elements.webllmModelSelect.addEventListener("change", () => {
  state.selectedWebLLMModel = state.catalogModels.find((model) => model.id === elements.webllmModelSelect.value) ?? null;
  renderSelectedModelDetails();
});
document.querySelector("#modelButton").addEventListener("click", () => {
  if (!document.querySelector("#modelNotice").hidden) refreshModelCache();
});
elements.checkCapabilitiesButton.addEventListener("click", checkDeviceCapabilities);
initializeRouter(handleRoute);
setTheme(state.theme);
registerServiceWorker();
updateNetworkStatus(false);
refreshStorageEstimate();
loadModelCatalog().finally(() => initializeLocalPersistence());
