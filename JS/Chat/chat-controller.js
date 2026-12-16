import { ConversationManager } from "./conversation-manager.js";
import { createMessageElement, updateMessageElement } from "./message-renderer.js";
import { StreamingMessage } from "./streaming.js";

export class ChatController {
  constructor(manager = new ConversationManager()) {
    this.manager = manager;
    this.elements = {
      newChatButtons: [document.querySelector("#newChatButton"), document.querySelector("#mobileNewChatButton")],
      sidebar: document.querySelector("#sidebar"),
      sidebarBackdrop: document.querySelector("#sidebarBackdrop"),
      mobileHistoryButton: document.querySelector("#mobileHistoryButton"),
      closeSidebarButton: document.querySelector("#closeSidebarButton"),
      conversationList: document.querySelector("#conversationList"),
      historyEmpty: document.querySelector("#historyEmpty"),
      conversationView: document.querySelector("#conversationView"),
      welcomePanel: document.querySelector("#welcomePanel"),
      messageList: document.querySelector("#messageList"),
      activeTitle: document.querySelector("#activeConversationTitle"),
      form: document.querySelector("#chatForm"),
      input: document.querySelector("#messageInput"),
      sendButton: document.querySelector("#sendButton"),
      stopGenerationButton: document.querySelector("#stopGenerationButton"),
      composerCaption: document.querySelector("#composerCaption")
    };
    this.runtime = null;
    this.isGenerating = false;
    this.activeGenerationConversationId = null;
  }

  initialize() {
    this.elements.newChatButtons.forEach((button) => button.addEventListener("click", () => this.createConversation()));
    this.elements.mobileHistoryButton.addEventListener("click", () => this.toggleSidebar());
    this.elements.closeSidebarButton.addEventListener("click", () => this.closeSidebar());
    this.elements.sidebarBackdrop.addEventListener("click", () => this.closeSidebar());
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.elements.sidebar.classList.contains("mobile-open")) {
        this.closeSidebar();
      }
    });
    this.elements.form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.sendMessage();
    });
    this.elements.stopGenerationButton.addEventListener("click", () => this.runtime?.abortGeneration());
    this.elements.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        this.elements.form.requestSubmit();
      }
    });
    this.elements.input.addEventListener("input", () => this.resizeInput());
    this.elements.conversationList.addEventListener("click", (event) => this.handleConversationAction(event));
    document.querySelector(".suggestion-grid").addEventListener("click", (event) => {
      const button = event.target.closest("[data-prompt]");
      if (!button) return;
      this.elements.input.value = button.dataset.prompt;
      this.resizeInput();
      this.elements.input.focus();
      this.elements.input.setSelectionRange(this.elements.input.value.length, this.elements.input.value.length);
    });
    this.render();
    return this;
  }

  setRuntime(runtime) {
    this.runtime = runtime;
    this.updateRuntimeControls();
    return this;
  }

  updateRuntimeControls() {
    this.elements.sendButton.disabled = this.isGenerating || !this.runtime?.modelLoaded;
    this.elements.stopGenerationButton.hidden = !this.isGenerating;
    this.elements.sendButton.hidden = this.isGenerating;
  }

  createConversation() {
    const conversation = this.manager.createConversation();
    this.closeSidebar();
    this.render();
    this.elements.input.focus();
    return conversation;
  }

  selectConversation(id) {
    if (!this.manager.selectConversation(id)) return false;
    this.closeSidebar();
    this.render();
    this.elements.input.focus();
    return true;
  }

  toggleSidebar() {
    const shouldOpen = !this.elements.sidebar.classList.contains("mobile-open");
    this.elements.sidebar.classList.toggle("mobile-open", shouldOpen);
    this.elements.sidebarBackdrop.hidden = !shouldOpen;
    this.elements.mobileHistoryButton.setAttribute("aria-expanded", String(shouldOpen));
    this.elements.mobileHistoryButton.setAttribute(
      "aria-label",
      shouldOpen ? "Close conversation history" : "Open conversation history"
    );
    if (shouldOpen) this.elements.closeSidebarButton.focus();
  }

  closeSidebar() {
    const wasOpen = this.elements.sidebar.classList.contains("mobile-open");
    this.elements.sidebar.classList.remove("mobile-open");
    this.elements.sidebarBackdrop.hidden = true;
    this.elements.mobileHistoryButton.setAttribute("aria-expanded", "false");
    this.elements.mobileHistoryButton.setAttribute("aria-label", "Open conversation history");
    if (wasOpen && window.innerWidth <= 560) this.elements.mobileHistoryButton.focus();
  }

  async sendMessage() {
    if (this.isGenerating || !this.runtime?.modelLoaded) return false;
    const content = this.elements.input.value.trim();
    if (!content) return false;
    let conversation = this.manager.getActiveConversation();
    if (!conversation) conversation = this.manager.createConversation();
    this.manager.addMessage(conversation.id, { role: "user", content });
    const messages = conversation.messages
      .filter((message) => message.status === "complete")
      .map(({ role, content: messageContent }) => ({ role, content: messageContent }));
    this.elements.input.value = "";
    this.resizeInput();
    this.render();
    this.elements.input.focus();
    this.isGenerating = true;
    this.activeGenerationConversationId = conversation.id;
    this.updateRuntimeControls();

    let stream;
    try {
      stream = this.startAssistantStream(conversation.id);
      const result = await this.runtime.generate(messages, {
        onToken: (token) => stream.appendChunk(token)
      });
      if (result.status === "generation-cancelled") stream.cancel();
      else stream.finish();
    } catch (error) {
      if (stream?.message.status === "streaming") stream.fail(error);
      else this.elements.composerCaption.textContent =
        error instanceof Error ? error.message : "The local response could not be started.";
    } finally {
      this.isGenerating = false;
      this.activeGenerationConversationId = null;
      this.updateRuntimeControls();
    }
    return true;
  }

  startAssistantStream(conversationId = this.manager.activeConversationId) {
    if (!conversationId || !this.manager.getConversation(conversationId)) {
      throw new Error("Select a conversation before starting an assistant stream.");
    }
    const message = this.manager.addMessage(conversationId, {
      role: "assistant",
      content: "",
      status: "streaming"
    });
    this.render();
    const element = [...this.elements.messageList.querySelectorAll("[data-message-id]")]
      .find((candidate) => candidate.dataset.messageId === message.id);
    if (!element) throw new Error("The streaming message could not be mounted.");
    return new StreamingMessage(message, element, () => {
      if (this.manager.activeConversationId !== conversationId) return;
      const currentElement = [...this.elements.messageList.querySelectorAll("[data-message-id]")]
        .find((candidate) => candidate.dataset.messageId === message.id);
      if (currentElement && currentElement !== element) updateMessageElement(currentElement, message);
      this.manager.notifyChange();
      this.scrollToLatest();
    });
  }

  handleConversationAction(event) {
    const actionButton = event.target.closest("[data-action]");
    if (actionButton) {
      const item = actionButton.closest("[data-conversation-id]");
      if (!item) return;
      const id = item.dataset.conversationId;
      const conversation = this.manager.getConversation(id);
      if (!conversation) return;

      if (actionButton.dataset.action === "rename") {
        const title = window.prompt("Rename conversation", conversation.title);
        if (title !== null && this.manager.renameConversation(id, title)) this.render();
      } else if (actionButton.dataset.action === "clear") {
        if (window.confirm("Clear all messages in this conversation?")) {
          if (this.activeGenerationConversationId === id) this.runtime?.abortGeneration();
          this.manager.clearConversation(id);
          this.render();
        }
      } else if (actionButton.dataset.action === "delete") {
        if (window.confirm("Delete this conversation? This cannot be undone.")) {
          if (this.activeGenerationConversationId === id) this.runtime?.abortGeneration();
          this.manager.deleteConversation(id);
          this.render();
        }
      }

      this.closeSidebar();
      return;
    }

    const selectButton = event.target.closest(".conversation-link");
    if (selectButton) this.selectConversation(selectButton.dataset.conversationId);
  }

  resizeInput() {
    this.elements.input.style.height = "auto";
    this.elements.input.style.height = `${Math.min(this.elements.input.scrollHeight, 140)}px`;
  }

  renderHistory() {
    const { conversationList, historyEmpty } = this.elements;
    conversationList.replaceChildren();
    historyEmpty.hidden = this.manager.conversations.length > 0;
    conversationList.append(historyEmpty);

    this.manager.conversations.forEach((conversation) => {
      const item = document.createElement("li");
      item.className = "conversation-item";
      item.dataset.conversationId = conversation.id;

      const select = document.createElement("button");
      select.className = "conversation-link";
      select.type = "button";
      select.dataset.conversationId = conversation.id;
      select.textContent = conversation.title;
      if (conversation.id === this.manager.activeConversationId) select.setAttribute("aria-current", "page");

      const details = document.createElement("details");
      details.className = "conversation-menu";
      const summary = document.createElement("summary");
      summary.setAttribute("aria-label", `Actions for ${conversation.title}`);
      summary.textContent = "•••";
      details.append(summary);

      const menu = document.createElement("div");
      menu.className = "conversation-menu-items";
      this.addConversationAction(menu, "rename", "Rename");
      if (conversation.id === this.manager.activeConversationId) {
        this.addConversationAction(menu, "clear", "Clear messages");
      }
      this.addConversationAction(menu, "delete", "Delete");
      details.append(menu);
      item.append(select, details);
      conversationList.append(item);
    });
  }

  addConversationAction(menu, action, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "conversation-action";
    button.dataset.action = action;
    button.textContent = label;
    menu.append(button);
  }

  renderMessages() {
    const conversation = this.manager.getActiveConversation();
    const { messageList, welcomePanel, activeTitle } = this.elements;
    messageList.replaceChildren();
    welcomePanel.hidden = Boolean(conversation?.messages.length);
    activeTitle.textContent = conversation?.title ?? "Private AI, on your terms";

    conversation?.messages.forEach((message) => messageList.append(createMessageElement(message)));
    this.scrollToLatest();
  }

  render() {
    this.renderHistory();
    this.renderMessages();
  }

  scrollToLatest() {
    window.requestAnimationFrame(() => {
      this.elements.conversationView.scrollTop = this.elements.conversationView.scrollHeight;
      document.querySelector(".chat-area").scrollTop = document.querySelector(".chat-area").scrollHeight;
    });
  }
}

export const chatController = new ChatController();
