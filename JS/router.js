const ROUTES = new Set(["chat", "settings"]);

function currentRoute() {
  const route = window.location.hash.replace(/^#\/?/, "").split("/")[0];
  return ROUTES.has(route) ? route : "chat";
}

export function navigate(route) {
  const nextRoute = ROUTES.has(route) ? route : "chat";
  const nextHash = `#/${nextRoute}`;
  if (window.location.hash === nextHash) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    window.location.hash = nextHash;
  }
}

export function initializeRouter(onRouteChange) {
  const updateRoute = () => onRouteChange(currentRoute());
  window.addEventListener("hashchange", updateRoute);
  if (!window.location.hash) {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#/chat`);
  }
  updateRoute();
}
