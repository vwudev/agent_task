const DEFAULT_CATALOG_URL = new URL("../../Data/model-catalog.json", import.meta.url);
const HUGGING_FACE_API = "https://huggingface.co/api/models/";
const REPOSITORY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;

export class ModelCatalogError extends Error {
  constructor(message, code = "MODEL_CATALOG_ERROR") {
    super(message);
    this.name = "ModelCatalogError";
    this.code = code;
  }
}

export class ModelCatalog {
  constructor(url = DEFAULT_CATALOG_URL) {
    this.url = url;
    this.catalogPromise = null;
  }

  async load() {
    if (!this.catalogPromise) {
      this.catalogPromise = fetch(this.url)
        .then((response) => {
          if (!response.ok) {
            throw new ModelCatalogError(`The verified model catalog returned HTTP ${response.status}.`);
          }
          return response.json();
        })
        .then((catalog) => {
          if (catalog?.schemaVersion !== 1 || !Array.isArray(catalog.models) || catalog.models.length === 0) {
            throw new ModelCatalogError("The verified model catalog has an unsupported format.");
          }
          catalog.models.forEach((model) => this.validateEntry(model));
          return catalog;
        })
        .catch((error) => {
          this.catalogPromise = null;
          throw error;
        });
    }
    return this.catalogPromise;
  }

  validateEntry(model) {
    if (
      model?.runtime !== "webllm"
      || typeof model.id !== "string"
      || typeof model.name !== "string"
      || typeof model.description !== "string"
      || model.runtimeCompatibility?.package !== "@mlc-ai/web-llm"
      || typeof model.runtimeCompatibility?.version !== "string"
      || model.runtimeCompatibility?.modelId !== model.id
      || !Number.isInteger(model.configuration?.contextWindow)
      || typeof model.configuration?.quantization !== "string"
      || !(model.estimatedDownloadSizeBytes === null || Number.isFinite(model.estimatedDownloadSizeBytes))
      || !(model.estimatedVramMb === null || Number.isFinite(model.estimatedVramMb))
    ) {
      throw new ModelCatalogError("A model entry is missing verified runtime or configuration details.");
    }
  }

  async search(query = "") {
    const catalog = await this.load();
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return [...catalog.models];
    return catalog.models.filter((model) =>
      `${model.name} ${model.id} ${model.description}`.toLocaleLowerCase().includes(normalized)
    );
  }

  async getVerifiedModel(modelId) {
    const catalog = await this.load();
    const model = catalog.models.find((entry) => entry.id === modelId);
    if (!model) throw new ModelCatalogError("This model is not in the verified WebLLM catalog.", "UNVERIFIED_MODEL");
    return model;
  }

  async findHuggingFaceGGUFRepository(repository, { signal } = {}) {
    const normalizedRepository = String(repository ?? "").trim().replace(/^https:\/\/huggingface\.co\//i, "").replace(/\/+$/, "");
    if (!REPOSITORY_PATTERN.test(normalizedRepository)) {
      throw new ModelCatalogError("Enter a Hugging Face repository as owner/model-name.", "INVALID_REPOSITORY");
    }

    const encodedRepository = normalizedRepository.split("/").map(encodeURIComponent).join("/");
    let response;
    try {
      response = await fetch(`${HUGGING_FACE_API}${encodedRepository}`, { signal });
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      throw new ModelCatalogError("Could not reach Hugging Face. Check your connection and try again.", "NETWORK_ERROR");
    }
    if (response.status === 404) {
      throw new ModelCatalogError("That Hugging Face repository was not found or is not public.", "REPOSITORY_NOT_FOUND");
    }
    if (response.status === 401 || response.status === 403) {
      throw new ModelCatalogError("This repository is private or gated and cannot be checked without authentication.", "REPOSITORY_RESTRICTED");
    }
    if (!response.ok) {
      throw new ModelCatalogError(`Hugging Face could not verify this repository (HTTP ${response.status}).`, "REPOSITORY_CHECK_FAILED");
    }

    const details = await response.json();
    const siblings = Array.isArray(details.siblings) ? details.siblings : [];
    const files = siblings
      .map((file) => file?.rfilename)
      .filter((name) =>
        typeof name === "string"
        && /\.gguf$/i.test(name)
        && !/(?:mmproj|lora|adapter)/i.test(name)
      )
      .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
    if (!files.length) {
      throw new ModelCatalogError("This repository has no usable .gguf model file. WebLLM-format files cannot be loaded by the GGUF runtime.", "GGUF_NOT_FOUND");
    }
    return {
      repository: normalizedRepository,
      revision: typeof details.sha === "string" ? details.sha : "main",
      files
    };
  }
}
