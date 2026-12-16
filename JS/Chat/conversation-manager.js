let conversationSequence = 0;

function createId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${conversationSequence++}`;
}

export class ConversationManager {
  constructor() {
    this.conversations = [];
    this.activeConversationId = null;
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
      messages: []
    };
    this.conversations.unshift(conversation);
    this.activeConversationId = conversation.id;
    return conversation;
  }

  selectConversation(id) {
    const conversation = this.getConversation(id);
    if (!conversation) return false;
    this.activeConversationId = conversation.id;
    return true;
  }

  renameConversation(id, title) {
    const conversation = this.getConversation(id);
    const nextTitle = String(title).trim().slice(0, 80);
    if (!conversation || !nextTitle) return false;
    conversation.title = nextTitle;
    return true;
  }

  deleteConversation(id) {
    const index = this.conversations.findIndex((conversation) => conversation.id === id);
    if (index < 0) return false;
    this.conversations.splice(index, 1);
    if (this.activeConversationId === id) {
      this.activeConversationId = this.conversations[0]?.id ?? null;
    }
    return true;
  }

  clearConversation(id) {
    const conversation = this.getConversation(id);
    if (!conversation) return false;
    conversation.messages = [];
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
    return message;
  }
}
