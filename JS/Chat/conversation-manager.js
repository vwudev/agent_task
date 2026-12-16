let conversationSequence = 0;

function createId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${conversationSequence++}`;
}

export class ConversationManager {
  constructor(onChange = () => {}) {
    this.conversations = [];
    this.activeConversationId = null;
    this.onChange = onChange;
  }

  setChangeHandler(handler) {
    this.onChange = typeof handler === "function" ? handler : () => {};
    return this;
  }

  restore(records, activeConversationId = null) {
    if (!Array.isArray(records)) throw new TypeError("Conversation records must be an array.");
    this.conversations = records
      .filter((conversation) => conversation && typeof conversation.id === "string" && typeof conversation.title === "string")
      .map((conversation) => ({
        id: conversation.id,
        title: conversation.title.slice(0, 80),
        createdAt: conversation.createdAt || new Date().toISOString(),
        updatedAt: conversation.updatedAt || new Date().toISOString(),
        messages: Array.isArray(conversation.messages)
          ? conversation.messages.filter((message) =>
            message
            && typeof message.id === "string"
            && (message.role === "user" || message.role === "assistant")
            && typeof message.content === "string"
            && ["complete", "streaming", "error", "cancelled"].includes(message.status)
          ).map((message) => ({
            id: message.id,
            role: message.role,
            content: message.content.slice(0, 4000),
            timestamp: typeof message.timestamp === "string" ? message.timestamp : new Date().toISOString(),
            status: message.status === "streaming" ? "cancelled" : message.status,
            errorMessage: typeof message.errorMessage === "string" ? message.errorMessage : ""
          }))
          : []
      }));
    this.activeConversationId = this.conversations.some((conversation) => conversation.id === activeConversationId)
      ? activeConversationId
      : this.conversations[0]?.id ?? null;
    return this;
  }

  notifyChange() {
    this.onChange(this);
  }

  getActiveConversation() {
    return this.conversations.find((conversation) => conversation.id === this.activeConversationId) ?? null;
  }

  getConversation(id) {
    return this.conversations.find((conversation) => conversation.id === id) ?? null;
  }

  createConversation() {
    const conversation = {
      id: createId(),
      title: "New conversation",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: []
    };
    this.conversations.unshift(conversation);
    this.activeConversationId = conversation.id;
    this.notifyChange();
    return conversation;
  }

  selectConversation(id) {
    const conversation = this.getConversation(id);
    if (!conversation) return false;
    this.activeConversationId = conversation.id;
    this.notifyChange();
    return true;
  }

  renameConversation(id, title) {
    const conversation = this.getConversation(id);
    const nextTitle = String(title).trim().slice(0, 80);
    if (!conversation || !nextTitle) return false;
    conversation.title = nextTitle;
    conversation.updatedAt = new Date().toISOString();
    this.notifyChange();
    return true;
  }

  deleteConversation(id) {
    const index = this.conversations.findIndex((conversation) => conversation.id === id);
    if (index < 0) return false;
    this.conversations.splice(index, 1);
    if (this.activeConversationId === id) {
      this.activeConversationId = this.conversations[0]?.id ?? null;
    }
    this.notifyChange();
    return true;
  }

  clearConversation(id) {
    const conversation = this.getConversation(id);
    if (!conversation) return false;
    conversation.messages = [];
    conversation.updatedAt = new Date().toISOString();
    this.notifyChange();
    return true;
  }

  addMessage(id, { role, content = "", status = "complete", timestamp = new Date().toISOString() }) {
    const conversation = this.getConversation(id);
    if (!conversation) throw new Error("Cannot add a message to a missing conversation.");
    if (role !== "user" && role !== "assistant") throw new TypeError("Message role must be user or assistant.");
    if (!["complete", "streaming", "error", "cancelled"].includes(status)) throw new TypeError("Invalid message status.");
    if (typeof content !== "string") throw new TypeError("Message content must be text.");

    const message = {
      id: createId(),
      role,
      content,
      timestamp,
      status,
      errorMessage: ""
    };
    conversation.messages.push(message);

    if (role === "user" && conversation.title === "New conversation") {
      const title = content.replace(/\s+/g, " ").trim();
      conversation.title = title.length > 34 ? `${title.slice(0, 34)}…` : title;
    }
    conversation.updatedAt = new Date().toISOString();
    this.notifyChange();
    return message;
  }
}
