import { APP_CONFIG } from "./config.js";
import { initializeEvents } from "./events.js";
import { initializeRouter } from "./router.js";
import { chatController } from "./Chat/chat-controller.js";
import { detectDeviceCapabilities, formatBytes } from "./AI/device-capability.js";
import { LocalAIRuntime } from "./AI/runtime.js";

const state = {
  theme: window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light",
  capabilitiesChecked: false,
  loadingModel: false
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
  composerCaption: document.querySelector("#composerCaption")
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
  navigator.serviceWorker.register(APP_CONFIG.serviceWorkerPath, { scope: "./" }).catch((error) => {
    console.error("Service worker registration failed:", error);
  });
}

function renderInferenceReadiness() {
  if (!state.capabilitiesChecked) return;
  const runtimeStatus = runtime.status;
  if (runtime.modelLoaded) {
    setCapabilityValue("inferenceStatus", "Ready — model loaded for on-device inference", "available");
  } else if (runtimeStatus.state === "error") {
    setCapabilityValue("inferenceStatus", `Not ready — ${runtimeStatus.message}`, "limited");
  } else {
    setCapabilityValue("inferenceStatus", "Not ready — load the model from the top bar", "limited");
  }
}

function renderRuntimeStatus(status) {
  elements.modelStatus.textContent = status.message;
  elements.modelIndicator.dataset.state = status.modelLoaded
    ? "ready"
    : status.state === "error"
      ? "error"
      : "idle";
  elements.loadModelButton.hidden = status.modelLoaded;
  elements.unloadModelButton.hidden = !status.modelLoaded;
  elements.loadModelButton.disabled = state.loadingModel || ["initializing", "loading-model", "generating", "unloading"].includes(status.state);
  elements.unloadModelButton.disabled = ["generating", "stopping-generation", "unloading"].includes(status.state);

  if (status.state === "loading-model") {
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

const runtime = new LocalAIRuntime({ onStatus: renderRuntimeStatus });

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

async function loadLocalModel() {
  state.loadingModel = true;
  elements.loadModelButton.disabled = true;
  elements.modelStatus.textContent = "Loading the model catalog…";
  try {
    const catalog = await runtime.getModelCatalog();
    const model = catalog.models[0];
    elements.modelPanelTitle.textContent = model.name;
    await runtime.loadModel(model.modelId);
  } catch (error) {
    runtime.publishStatus({
      state: "error",
      message: error instanceof Error ? error.message : "The local model could not be loaded.",
      errorCode: error.code || "MODEL_INITIALIZATION_FAILED",
      modelLoaded: runtime.modelLoaded,
      modelId: runtime.modelId
    });
  } finally {
    state.loadingModel = false;
    renderRuntimeStatus(runtime.status);
  }
}

async function unloadLocalModel() {
  elements.unloadModelButton.disabled = true;
  try {
    await runtime.unload();
  } catch (error) {
    runtime.publishStatus({
      state: "error",
      message: error instanceof Error ? error.message : "The local model could not be unloaded.",
      errorCode: error.code || "UNLOAD_FAILED",
      modelLoaded: runtime.modelLoaded,
      modelId: runtime.modelId
    });
  } finally {
    renderRuntimeStatus(runtime.status);
  }
}

initializeEvents({
  onToggleTheme: () => setTheme(state.theme === "dark" ? "light" : "dark"),
  onSetTheme: setTheme
});
chatController.initialize().setRuntime(runtime);
elements.loadModelButton.addEventListener("click", loadLocalModel);
elements.unloadModelButton.addEventListener("click", unloadLocalModel);
elements.checkCapabilitiesButton.addEventListener("click", checkDeviceCapabilities);
initializeRouter(handleRoute);
setTheme(state.theme);
registerServiceWorker();
