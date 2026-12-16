function readProperty(object, property) {
  try {
    return { value: object?.[property], error: false };
  } catch {
    return { value: undefined, error: true };
  }
}

function readAdapterInfo(adapter) {
  const result = readProperty(adapter, "info");
  if (result.error || !result.value || typeof result.value !== "object") return null;

  const info = {};
  for (const key of ["vendor", "architecture", "device", "description"]) {
    const field = readProperty(result.value, key);
    if (!field.error && typeof field.value === "string" && field.value.trim()) {
      info[key] = field.value.trim();
    }
  }
  return Object.keys(info).length ? info : null;
}

export async function detectWebGPU(navigatorObject = globalThis.navigator, secureContext = globalThis.isSecureContext === true) {
  const gpuResult = readProperty(navigatorObject, "gpu");
  const gpu = gpuResult.value;
  const requestAdapterResult = readProperty(gpu, "requestAdapter");
  const apiSupported = !gpuResult.error && typeof requestAdapterResult.value === "function";

  if (!apiSupported) {
    return {
      apiSupported: false,
      status: gpuResult.error || requestAdapterResult.error ? "error" : "unsupported",
      adapterAvailable: null,
      adapterInfo: null
    };
  }
  if (!secureContext) {
    return { apiSupported: true, status: "requires-secure-context", adapterAvailable: null, adapterInfo: null };
  }

  try {
    const adapter = await requestAdapterResult.value.call(gpu);
    if (!adapter) {
      return { apiSupported: true, status: "unavailable", adapterAvailable: false, adapterInfo: null };
    }
    return {
      apiSupported: true,
      status: "available",
      adapterAvailable: true,
      adapterInfo: readAdapterInfo(adapter)
    };
  } catch {
    return { apiSupported: true, status: "error", adapterAvailable: null, adapterInfo: null };
  }
}

export async function detectStorageCapabilities(
  navigatorObject = globalThis.navigator,
  secureContext = globalThis.isSecureContext === true
) {
  const storageResult = readProperty(navigatorObject, "storage");
  const storage = storageResult.value;
  const estimateResult = readProperty(storage, "estimate");
  const directoryResult = readProperty(storage, "getDirectory");
  const storageSupported = !storageResult.error && Boolean(storage);

  let estimateStatus = "unsupported";
  let usageBytes = null;
  let quotaBytes = null;
  if (typeof estimateResult.value === "function") {
    try {
      const estimate = await estimateResult.value.call(storage);
      usageBytes = Number.isFinite(estimate?.usage) && estimate.usage >= 0 ? estimate.usage : null;
      quotaBytes = Number.isFinite(estimate?.quota) && estimate.quota >= 0 ? estimate.quota : null;
      estimateStatus = usageBytes !== null && quotaBytes !== null
        ? "available"
        : usageBytes !== null || quotaBytes !== null
          ? "partial"
          : "unavailable";
    } catch {
      estimateStatus = "error";
    }
  } else if (estimateResult.error) {
    estimateStatus = "error";
  }

  let opfsStatus = "unsupported";
  if (typeof directoryResult.value === "function") {
    if (!secureContext) {
      opfsStatus = "requires-secure-context";
    } else {
      try {
        await directoryResult.value.call(storage);
        opfsStatus = "available";
      } catch {
        opfsStatus = "unavailable";
      }
    }
  } else if (directoryResult.error) {
    opfsStatus = "error";
  }

  return {
    supported: storageSupported,
    estimateStatus,
    usageBytes,
    quotaBytes,
    opfs: {
      supported: typeof directoryResult.value === "function" && !directoryResult.error,
      status: opfsStatus
    }
  };
}

function isIndexedDBAvailable() {
  try {
    return typeof globalThis.indexedDB !== "undefined" && Boolean(globalThis.indexedDB);
  } catch {
    return false;
  }
}

function isWorkerAvailable() {
  try {
    return typeof globalThis.Worker === "function";
  } catch {
    return false;
  }
}

function buildCompatibility(secureContext, webGPU, workerSupported, indexedDBSupported, storage) {
  const warnings = [];
  if (!secureContext) warnings.push("A secure context (HTTPS or localhost) is required for local browser capabilities.");
  if (webGPU.status === "unsupported") warnings.push("This browser does not expose the WebGPU adapter API.");
  if (webGPU.status === "requires-secure-context") warnings.push("WebGPU adapter access requires a secure context.");
  if (webGPU.status === "unavailable") warnings.push("The browser did not provide a GPU adapter.");
  if (webGPU.status === "error") warnings.push("The browser could not complete the WebGPU adapter check.");
  if (!workerSupported) warnings.push("Web Workers are unavailable in this browser.");
  if (!indexedDBSupported) warnings.push("IndexedDB is unavailable in this browser.");
  if (!storage.supported) warnings.push("The Storage API is unavailable in this browser.");
  else if (storage.estimateStatus !== "available") warnings.push("The browser storage estimate is incomplete or unavailable.");
  if (storage.opfs.status === "unsupported") warnings.push("Origin Private File System (OPFS) is unavailable.");
  if (storage.opfs.status === "requires-secure-context") warnings.push("OPFS requires a secure context.");
  if (storage.opfs.status === "unavailable" || storage.opfs.status === "error") {
    warnings.push("The browser could not access OPFS.");
  }

  const coreRequirementsMet = secureContext && webGPU.adapterAvailable === true && workerSupported;
  const storageFeaturesMet = indexedDBSupported
    && storage.supported
    && storage.estimateStatus === "available"
    && storage.opfs.status === "available";
  const status = !coreRequirementsMet ? "limited" : storageFeaturesMet ? "supported" : "partial";
  const label = status === "supported"
    ? "Core browser, GPU, and storage capabilities detected"
    : status === "partial"
      ? "Core GPU capabilities detected; storage support is partial"
      : "Limited compatibility for local inference";

  return { status, label, warnings };
}

export async function detectDeviceCapabilities({
  navigatorObject = globalThis.navigator,
  secureContext = globalThis.isSecureContext === true,
  workerSupported = isWorkerAvailable(),
  indexedDBSupported = isIndexedDBAvailable()
} = {}) {
  const [webGPU, storage] = await Promise.all([
    detectWebGPU(navigatorObject, secureContext),
    detectStorageCapabilities(navigatorObject, secureContext)
  ]);
  const compatibility = buildCompatibility(secureContext, webGPU, workerSupported, indexedDBSupported, storage);

  return {
    checkedAt: new Date().toISOString(),
    secureContext,
    webGPU,
    workerSupported,
    indexedDBSupported,
    storage,
    compatibility,
    inference: {
      ready: false,
      status: "not-ready",
      reason: "Browser capability checks do not verify that a model has been loaded."
    }
  };
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unavailable";
  if (bytes < 1024) return `~${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `~${size.toFixed(1)} ${units[unitIndex]}`;
}
