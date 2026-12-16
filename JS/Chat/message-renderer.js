const LANGUAGE_ALIASES = new Map([
  ["js", "javascript"],
  ["mjs", "javascript"],
  ["cjs", "javascript"],
  ["ts", "typescript"],
  ["py", "python"],
  ["html", "html"],
  ["xml", "html"],
  ["sh", "bash"],
  ["shell", "bash"],
  ["yml", "yaml"]
]);

const KEYWORDS = {
  javascript: new Set("async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield true false null undefined".split(" ")),
  typescript: new Set("abstract any as async await boolean break case catch class const constructor continue declare default delete do else enum export extends false finally for from function get if implements import in infer instanceof interface is keyof let module namespace never new null number object of package private protected public readonly require return set static string super switch symbol this throw true try type typeof undefined unique unknown var void while".split(" ")),
  python: new Set("and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield".split(" ")),
  json: new Set(["true", "false", "null"]),
  css: new Set("important inherit initial unset revert none auto block flex grid inline absolute fixed relative sticky static transparent currentColor".split(" ")),
  html: new Set(),
  bash: new Set("case do done elif else esac fi for function if in select then time until while".split(" ")),
  yaml: new Set(["true", "false", "null", "yes", "no", "on", "off"]),
  sql: new Set("add all alter as asc begin by case commit constraint create cross current_date database delete desc distinct drop else end except exists foreign from full group having in index inner insert into is join key left like limit not null offset on or order outer primary references right rollback select set table then union unique update values when where with".split(" "))
};

function safeHref(rawHref) {
  try {
    const url = new URL(rawHref, document.baseURI);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function appendInline(parent, text) {
  const pattern = /\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*]+)\*|_([^_]+)_/g;
  let cursor = 0;

  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) parent.append(document.createTextNode(text.slice(cursor, index)));

    if (match[1] !== undefined) {
      const href = safeHref(match[2]);
      if (href) {
        const link = document.createElement("a");
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = match[1];
        if (match[3]) link.title = match[3];
        parent.append(link);
      } else {
        parent.append(document.createTextNode(match[0]));
      }
    } else if (match[4] !== undefined) {
      const code = document.createElement("code");
      code.className = "inline-code";
      code.textContent = match[4];
      parent.append(code);
    } else {
      const tagName = match[5] !== undefined || match[6] !== undefined
        ? "strong"
        : match[7] !== undefined
          ? "del"
          : "em";
      const emphasis = document.createElement(tagName);
      emphasis.textContent = match[5] ?? match[6] ?? match[7] ?? match[8] ?? match[9];
      parent.append(emphasis);
    }
    cursor = index + match[0].length;
  }

  if (cursor < text.length) parent.append(document.createTextNode(text.slice(cursor)));
}

function normalizeLanguage(language) {
  const normalized = language.toLowerCase();
  return LANGUAGE_ALIASES.get(normalized) ?? normalized;
}

function highlightCode(code, language) {
  const supported = KEYWORDS[language];
  if (!supported) return document.createTextNode(code);

  const lineComment = ["python", "bash", "yaml"].includes(language)
    ? "#[^\\n]*"
    : language === "sql"
      ? "--[^\\n]*"
      : "\\/\\/[^\\n]*";
  const blockComment = ["javascript", "typescript", "css", "sql"].includes(language)
    ? "\\/\\*[\\s\\S]*?\\*\\/"
    : "(?!)";
  const htmlComment = language === "html" ? "<!--[\\s\\S]*?-->" : "(?!)";
  const stringPattern = language === "html"
    ? "\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'"
    : "\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'|`(?:\\\\.|[^`\\\\])*`";
  const tokens = code.match(
    new RegExp(`${htmlComment}|${blockComment}|${lineComment}|${stringPattern}|\\b\\d+(?:\\.\\d+)?\\b|[A-Za-z_$][\\w$-]*|[{}()[\\].,:;]|[+*/%=!<>|&^~?-]+|\\s+|.`, "g")
  ) ?? [];
  const nextSignificantTokens = new Array(tokens.length);
  let nextSignificantToken;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    nextSignificantTokens[index] = nextSignificantToken;
    if (tokens[index].trim()) nextSignificantToken = tokens[index];
  }
  const fragment = document.createDocumentFragment();

  tokens.forEach((token, index) => {
    let tokenClass = "";
    const nextToken = nextSignificantTokens[index];

    if (/^(?:\/\/|\/\*|#|<!--)/.test(token)) tokenClass = "token-comment";
    else if (/^(?:"|'|`)/.test(token)) tokenClass = "token-string";
    else if (/^\d/.test(token)) tokenClass = "token-number";
    else if (/^[A-Za-z_$]/.test(token)) {
      if (supported.has(token) || (language === "sql" && supported.has(token.toLowerCase()))) {
        tokenClass = "token-keyword";
      }
      else if (nextToken === "(") tokenClass = "token-function";
      else if (nextToken === ":" || (language === "html" && nextToken === "=")) tokenClass = "token-property";
      else if (language === "html") tokenClass = "token-tag";
    } else if (/^[+*/%=!<>|&^?-]+$/.test(token)) {
      tokenClass = "token-operator";
    } else if (/^[{}()[\].,:;]$/.test(token)) {
      tokenClass = "token-punctuation";
    }

    if (tokenClass) {
      const span = document.createElement("span");
      span.className = tokenClass;
      span.textContent = token;
      fragment.append(span);
    } else {
      fragment.append(document.createTextNode(token));
    }
  });
  return fragment;
}

async function copyText(text, button) {
  const originalLabel = button.dataset.copyLabel;
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable in this browser.");
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch (error) {
    button.textContent = "Copy failed";
    button.title = error instanceof Error ? error.message : "Clipboard access failed.";
  }
  window.setTimeout(() => {
    button.textContent = originalLabel;
  }, 1800);
}

function createCodeBlock(codeText, language) {
  const wrapper = document.createElement("div");
  wrapper.className = "code-block";

  const toolbar = document.createElement("div");
  toolbar.className = "code-toolbar";
  const label = document.createElement("span");
  label.className = "code-language";
  label.textContent = language || "Code";
  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "copy-button";
  copyButton.dataset.copyLabel = "Copy code";
  copyButton.textContent = copyButton.dataset.copyLabel;
  copyButton.setAttribute("aria-live", "polite");
  copyButton.setAttribute("aria-label", "Copy code block");
  copyButton.addEventListener("click", () => copyText(codeText, copyButton));
  toolbar.append(label, copyButton);

  const pre = document.createElement("pre");
  const code = document.createElement("code");
  const normalizedLanguage = normalizeLanguage(language);
  if (KEYWORDS[normalizedLanguage]) code.classList.add(`language-${normalizedLanguage}`);
  code.append(highlightCode(codeText, normalizedLanguage));
  pre.append(code);
  wrapper.append(toolbar, pre);
  return wrapper;
}

function isBlockStart(line) {
  return /^ {0,3}(?:#{1,6}\s|```|~~~|>\s?|[-*+]\s+|\d+[.)]\s+)(.*)?$/.test(line)
    || /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line);
}

export function renderMarkdown(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const fragment = document.createDocumentFragment();
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const fence = line.match(/^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)?.*$/);
    if (fence) {
      const marker = fence[1];
      const language = (fence[2] ?? "").trim();
      const codeLines = [];
      index += 1;
      while (index < lines.length && !new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      fragment.append(createCodeBlock(codeLines.join("\n"), language));
      continue;
    }

    const heading = line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const element = document.createElement(`h${heading[1].length}`);
      appendInline(element, heading[2]);
      fragment.append(element);
      index += 1;
      continue;
    }

    if (/^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      fragment.append(document.createElement("hr"));
      index += 1;
      continue;
    }

    if (/^ {0,3}>/.test(line)) {
      const quote = document.createElement("blockquote");
      const paragraph = document.createElement("p");
      while (index < lines.length && /^ {0,3}>/.test(lines[index])) {
        if (paragraph.childNodes.length) paragraph.append(document.createElement("br"));
        appendInline(paragraph, lines[index].replace(/^ {0,3}>\s?/, ""));
        index += 1;
      }
      quote.append(paragraph);
      fragment.append(quote);
      continue;
    }

    const listStart = line.match(/^ {0,3}([-*+]|\d+[.)])\s+(.*)$/);
    if (listStart) {
      const ordered = /^\d/.test(listStart[1]);
      const list = document.createElement(ordered ? "ol" : "ul");
      while (index < lines.length) {
        const itemMatch = lines[index].match(/^ {0,3}([-*+]|\d+[.)])\s+(.*)$/);
        if (!itemMatch || /^\d/.test(itemMatch[1]) !== ordered) break;
        const item = document.createElement("li");
        appendInline(item, itemMatch[2]);
        list.append(item);
        index += 1;
      }
      fragment.append(list);
      continue;
    }

    const paragraphLines = [];
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
      paragraphLines.push(lines[index]);
      index += 1;
    }
    if (paragraphLines.length === 0) {
      paragraphLines.push(lines[index]);
      index += 1;
    }
    const paragraph = document.createElement("p");
    paragraphLines.forEach((paragraphLine, lineIndex) => {
      if (lineIndex) paragraph.append(document.createElement("br"));
      appendInline(paragraph, paragraphLine);
    });
    fragment.append(paragraph);
  }
  return fragment;
}

function formatTimestamp(timestamp) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? "Unknown time"
    : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

export function createMessageElement(message) {
  const article = document.createElement("article");
  article.className = `message message-${message.role}`;
  article.dataset.messageId = message.id;
  article.dataset.status = message.status;

  const header = document.createElement("header");
  header.className = "message-header";
  const role = document.createElement("strong");
  role.className = "message-role";
  role.textContent = message.role === "assistant" ? "Assistant" : "You";
  const timestamp = document.createElement("time");
  timestamp.className = "message-timestamp";
  timestamp.dateTime = message.timestamp;
  timestamp.textContent = formatTimestamp(message.timestamp);
  timestamp.title = message.timestamp;
  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "copy-button message-copy-button";
  copyButton.dataset.copyLabel = "Copy";
  copyButton.textContent = copyButton.dataset.copyLabel;
  copyButton.setAttribute("aria-live", "polite");
  copyButton.setAttribute("aria-label", `Copy ${message.role} message`);
  copyButton.addEventListener("click", () => copyText(message.content, copyButton));
  header.append(role, timestamp, copyButton);

  const content = document.createElement("div");
  content.className = "message-content";
  content.append(renderMarkdown(message.content));
  article.append(header, content);
  updateMessageElement(article, message);
  return article;
}

export function updateMessageElement(element, message) {
  element.dataset.status = message.status;
  element.setAttribute("aria-busy", String(message.status === "streaming"));
  const content = element.querySelector(".message-content");
  content.replaceChildren(renderMarkdown(message.content));

  element.querySelector(".message-state")?.remove();
  element.querySelector(".message-error")?.remove();
  if (message.status === "streaming") {
    const status = document.createElement("p");
    status.className = "message-state";
    status.setAttribute("role", "status");
    status.textContent = "Generating…";
    element.append(status);
  } else if (message.status === "cancelled") {
    const status = document.createElement("p");
    status.className = "message-state message-cancelled";
    status.setAttribute("role", "status");
    status.textContent = "Generation stopped.";
    element.append(status);
  } else if (message.status === "error") {
    const error = document.createElement("p");
    error.className = "message-error";
    error.setAttribute("role", "alert");
    error.textContent = message.errorMessage || "The response could not be completed.";
    element.append(error);
  }
}
