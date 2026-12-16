import { navigate } from "./router.js";

export function initializeEvents(handlers) {
  document.querySelector("#settingsButton").addEventListener("click", () => navigate("settings"));
  document.querySelector("#mobileSettingsButton").addEventListener("click", () => navigate("settings"));
  document.querySelector("#closeSettingsButton").addEventListener("click", () => navigate("chat"));
  document.querySelector("#settingsDialog").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) navigate("chat");
  });
  document.querySelector("#settingsDialog").addEventListener("close", () => {
    if (window.location.hash === "#/settings") navigate("chat");
  });

  document.querySelector("#modelButton").addEventListener("click", (event) => {
    const button = event.currentTarget;
    const notice = document.querySelector("#modelNotice");
    const isExpanded = button.getAttribute("aria-expanded") === "true";
    button.setAttribute("aria-expanded", String(!isExpanded));
    notice.hidden = isExpanded;
  });

  document.querySelector("#themeButton").addEventListener("click", handlers.onToggleTheme);
  document.querySelectorAll("[data-theme-choice]").forEach((button) => {
    button.addEventListener("click", () => handlers.onSetTheme(button.dataset.themeChoice));
  });

}
