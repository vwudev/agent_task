const DATABASE_NAME = "vwuai-local";
const DATABASE_VERSION = 1;

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error || new Error("IndexedDB operation failed.")));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () => reject(transaction.error || new Error("IndexedDB transaction was aborted.")));
    transaction.addEventListener("error", () => reject(transaction.error || new Error("IndexedDB transaction failed.")));
  });
}

export class LocalDatabase {
  constructor() {
    this.db = null;
  }

  async open() {
    if (this.db) return this.db;
    if (typeof indexedDB === "undefined") throw new Error("IndexedDB is unavailable in this browser.");
    this.db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.addEventListener("upgradeneeded", () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("conversations")) {
          db.createObjectStore("conversations", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("messages")) {
          const messages = db.createObjectStore("messages", { keyPath: "id" });
          messages.createIndex("conversationId", "conversationId", { unique: false });
        }
        if (!db.objectStoreNames.contains("settings")) {
          db.createObjectStore("settings", { keyPath: "key" });
        }
      });
      request.addEventListener("success", () => resolve(request.result));
      request.addEventListener("error", () => reject(request.error || new Error("Could not open the local database.")));
      request.addEventListener("blocked", () => reject(new Error("The local database is blocked by another open VwuAI tab.")));
    });
    this.db.addEventListener("versionchange", () => {
      this.db.close();
      this.db = null;
    });
    return this.db;
  }

  async saveConversation(conversation) {
    if (!conversation?.id || typeof conversation.title !== "string") throw new TypeError("Invalid conversation record.");
    const db = await this.open();
    const transaction = db.transaction(["conversations", "messages"], "readwrite");
    const conversationStore = transaction.objectStore("conversations");
    const messageStore = transaction.objectStore("messages");

    conversationStore.put({
      id: conversation.id,
      title: conversation.title.slice(0, 80),
      createdAt: conversation.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    const messageIndex = messageStore.index("conversationId");
    const existing = await requestToPromise(messageIndex.getAll(conversation.id));
    await Promise.all(existing.map((message) => requestToPromise(messageStore.delete(message.id))));

    for (const message of conversation.messages || []) {
      messageStore.put({
        id: message.id,
        conversationId: conversation.id,
        role: message.role,
        content: message.content,
        timestamp: message.timestamp,
        status: message.status,
        errorMessage: message.errorMessage || ""
      });
    }
    await transactionDone(transaction);
  }

  async deleteConversation(id) {
    const db = await this.open();
    const transaction = db.transaction(["conversations", "messages"], "readwrite");
    transaction.objectStore("conversations").delete(id);
    const messageIndex = transaction.objectStore("messages").index("conversationId");
    const cursorRequest = messageIndex.openKeyCursor(IDBKeyRange.only(id));
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (cursor) {
        transaction.objectStore("messages").delete(cursor.primaryKey);
        cursor.continue();
      }
    };
    await transactionDone(transaction);
  }

  async getConversations() {
    const db = await this.open();
    const transaction = db.transaction(["conversations", "messages"], "readonly");
    const conversationRecords = await requestToPromise(transaction.objectStore("conversations").getAll());
    const messageRecords = await requestToPromise(transaction.objectStore("messages").getAll());
    await transactionDone(transaction);
    const messagesByConversation = new Map();
    messageRecords.forEach((message) => {
      const group = messagesByConversation.get(message.conversationId) || [];
      group.push({
        id: message.id,
        role: message.role,
        content: message.content,
        timestamp: message.timestamp,
        status: message.status,
        errorMessage: message.errorMessage || ""
      });
      messagesByConversation.set(message.conversationId, group);
    });
    return conversationRecords
      .map((conversation) => ({
        id: conversation.id,
        title: conversation.title,
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt,
        messages: (messagesByConversation.get(conversation.id) || []).sort((left, right) =>
          String(left.timestamp).localeCompare(String(right.timestamp))
        )
      }))
      .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
  }

  async putSetting(key, value) {
    if (typeof key !== "string" || !key) throw new TypeError("A setting key is required.");
    const db = await this.open();
    const transaction = db.transaction("settings", "readwrite");
    transaction.objectStore("settings").put({ key, value, updatedAt: new Date().toISOString() });
    await transactionDone(transaction);
  }

  async getSetting(key) {
    const db = await this.open();
    const record = await requestToPromise(db.transaction("settings", "readonly").objectStore("settings").get(key));
    return record?.value;
  }

  async clearConversations() {
    const db = await this.open();
    const transaction = db.transaction(["conversations", "messages"], "readwrite");
    transaction.objectStore("conversations").clear();
    transaction.objectStore("messages").clear();
    await transactionDone(transaction);
  }

  async replaceConversations(conversations) {
    if (!Array.isArray(conversations)) throw new TypeError("Conversations must be an array.");
    await this.clearConversations();
    for (const conversation of conversations) await this.saveConversation(conversation);
  }
}
