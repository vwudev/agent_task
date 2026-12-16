import { updateMessageElement } from "./message-renderer.js";

export class StreamingMessage {
  constructor(message, element, onUpdate = () => {}) {
    if (message.role !== "assistant" || message.status !== "streaming") {
      throw new TypeError("A streaming message must be an assistant message with streaming status.");
    }
    this.message = message;
    this.element = element;
    this.onUpdate = onUpdate;
  }

  appendChunk(chunk) {
    if (this.message.status !== "streaming") throw new Error("Cannot append to a finished message.");
    if (typeof chunk !== "string") throw new TypeError("Stream chunks must be text.");
    this.message.content += chunk;
    this.update();
    return this;
  }

  finish() {
    if (this.message.status !== "streaming") throw new Error("Cannot finish a message that is no longer streaming.");
    this.message.status = "complete";
    this.update();
    return this.message;
  }

  fail(error) {
    if (this.message.status !== "streaming") throw new Error("Cannot fail a message that is no longer streaming.");
    this.message.status = "error";
    this.message.errorMessage = error instanceof Error ? error.message : String(error || "The response could not be completed.");
    this.update();
    return this.message;
  }

  cancel() {
    if (this.message.status !== "streaming") throw new Error("Cannot cancel a message that is no longer streaming.");
    this.message.status = "cancelled";
    this.update();
    return this.message;
  }

  update() {
    updateMessageElement(this.element, this.message);
    this.onUpdate(this.message);
  }
}
