const state = { functions: [], selected: null, busy: false };
const $ = (selector) => document.querySelector(selector);

const functionList = $("#functionList");
const searchInput = $("#functionSearch");
const form = $("#callForm");
const parameters = $("#parameters");
const submitButton = $("#submitButton");
const queryPreview = $("#queryPreview");
const resultOutput = $("#resultOutput");
const resultMeta = $("#resultMeta");
const toast = $("#toast");

function applyTheme(theme) {
  const dark = theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const button = $("#themeToggle");
  button.setAttribute("aria-label", dark ? "Включить светлую тему" : "Включить тёмную тему");
  button.title = dark ? "Включить светлую тему" : "Включить тёмную тему";
  button.querySelector(".theme-icon").textContent = dark ? "☀" : "☾";
  button.querySelector(".theme-label").textContent = dark ? "Светлая тема" : "Тёмная тема";
}

const savedTheme = localStorage.getItem("schnapsen-console-theme");
applyTheme(savedTheme === "dark" ? "dark" : "light");
$("#themeToggle").addEventListener("click", () => {
  const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("schnapsen-console-theme", nextTheme);
  applyTheme(nextTheme);
});

function showToast(message, isError = false) {
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.classList.add("visible");
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(() => toast.classList.remove("visible"), 2800);
}

function setConnection(ok, detail = "") {
  const status = $("#connectionStatus");
  status.classList.toggle("connected", ok);
  status.classList.toggle("disconnected", !ok);
  status.innerHTML = `<span class="status-dot"></span><span>${ok ? "База подключена" : "Нет подключения"}${detail ? ` · ${escapeHtml(detail)}` : ""}</span>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function argumentType(identityArguments, index) {
  const parts = splitSignature(identityArguments);
  const part = parts[index] || "unknown";
  return part.replace(/^\w+\s+/, "").trim();
}

function splitSignature(signature) {
  if (!signature) return [];
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < signature.length; index += 1) {
    const character = signature[index];
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (character === "," && depth === 0) {
      parts.push(signature.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(signature.slice(start).trim());
  return parts;
}

function renderFunctions() {
  const query = searchInput.value.trim().toLowerCase();
  functionList.replaceChildren();
  const visible = state.functions.filter((item) =>
    `${item.title} ${item.name} ${item.description}`.toLowerCase().includes(query)
  );
  $("#functionCount").textContent = String(visible.length);

  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "loading-row";
    empty.textContent = "Ничего не найдено";
    functionList.append(empty);
    return;
  }

  for (const item of visible) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `function-item${state.selected?.signature === item.signature ? " active" : ""}`;
    button.innerHTML = `<span class="function-symbol">ƒ</span><span class="function-label"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.name)}(${item.argumentCount})</small></span>`;
    button.addEventListener("click", () => selectFunction(item));
    functionList.append(button);
  }
}

function selectFunction(item) {
  state.selected = item;
  $("#selectedTitle").textContent = item.title;
  $("#functionDescription").textContent = item.description;
  $("#mutatingBadge").classList.toggle("hidden", !item.mutates);
  submitButton.disabled = false;
  renderFunctions();
  renderParameters();
  renderReference();
  updatePreview();
  resultMeta.textContent = "Ожидает вызова";
}

function renderParameters() {
  parameters.replaceChildren();
  if (!state.selected || state.selected.argumentCount === 0) {
    parameters.innerHTML = '<div class="empty-state">Функция не принимает аргументы.</div>';
    return;
  }

  state.selected.argumentNames.forEach((name, index) => {
    const wrapper = document.createElement("label");
    wrapper.className = "parameter-field";
    const id = `argument-${index}`;
    const example = state.selected.examples[index] || "";
    wrapper.innerHTML = `
      <span class="parameter-label"><span>${escapeHtml(name)}</span><code>${escapeHtml(argumentType(state.selected.identityArguments, index))}</code></span>
      <input id="${id}" data-argument-index="${index}" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(example || `Введите ${name}`)}">
      <span class="parameter-help">${escapeHtml(example ? `Например: ${example}` : "Обязательный аргумент")}</span>`;
    wrapper.querySelector("input").addEventListener("input", updatePreview);
    parameters.append(wrapper);
  });
}

function renderReference() {
  const item = state.selected;
  if (!item) return;
  const args = item.argumentNames.map((name, index) =>
    `<li class="argument-item"><code>${escapeHtml(name)}</code><span>${escapeHtml(argumentType(item.identityArguments, index))}${item.examples[index] ? ` · пример: ${escapeHtml(item.examples[index])}` : ""}</span></li>`
  ).join("");
  const exampleArgs = item.examples.map((example) => `'${String(example).replaceAll("'", "''")}'`).join(", ");
  $("#referenceContent").innerHTML = `
    <h3 class="reference-title">${escapeHtml(item.title)}</h3>
    <p class="reference-description">${escapeHtml(item.description)}</p>
    <div class="signature-label">Сигнатура</div>
    <div class="signature-box">${escapeHtml(item.signature)} → ${escapeHtml(item.returnType)}</div>
    <div class="example-label">Аргументы</div>
    <ul class="argument-list">${args || '<li class="argument-item"><span>Нет аргументов</span></li>'}</ul>
    <div class="example-label">Пример SQL</div>
    <div class="example-box">SELECT schnapsen.${escapeHtml(item.name)}(${escapeHtml(exampleArgs)});</div>`;
}

function getArguments() {
  return [...parameters.querySelectorAll("input[data-argument-index]")]
    .sort((left, right) => Number(left.dataset.argumentIndex) - Number(right.dataset.argumentIndex))
    .map((input) => input.value);
}

function literalPreview(value) {
  if (value === "") return "NULL";
  return `'${value.replaceAll("'", "''")}'`;
}

function updatePreview() {
  if (!state.selected) return;
  const args = getArguments();
  const placeholders = args.map(literalPreview).join(", ");
  queryPreview.textContent = `SELECT schnapsen.${state.selected.name}(${placeholders});`;
}

function normalizeResult(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value, null, 2);
}

async function executeSelected(event) {
  event.preventDefault();
  if (!state.selected || state.busy) return;
  const args = getArguments();
  const missing = args.findIndex((value) => value.trim() === "");
  if (missing !== -1) {
    const field = parameters.querySelector(`[data-argument-index="${missing}"]`);
    field.classList.add("invalid");
    field.focus();
    showToast(`Заполни аргумент ${state.selected.argumentNames[missing]}`, true);
    return;
  }
  for (const field of parameters.querySelectorAll("input")) field.classList.remove("invalid");

  state.busy = true;
  submitButton.disabled = true;
  submitButton.querySelector("span:first-child").textContent = "Выполняю…";
  resultMeta.textContent = "Запрос выполняется";
  resultOutput.classList.remove("error", "empty-result");
  resultOutput.textContent = "Выполняется запрос…";
  const startedAt = performance.now();

  try {
    const response = await fetch("/api/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: state.selected.name, args }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
    resultOutput.textContent = normalizeResult(payload.result);
    resultMeta.textContent = `${Math.round(performance.now() - startedAt)} мс · ${payload.rowCount} строка`;
    $("#copyResult").disabled = false;
    showToast("Функция выполнена");
  } catch (error) {
    resultOutput.classList.add("error");
    resultOutput.textContent = error.message;
    resultMeta.textContent = "Ошибка выполнения";
    $("#copyResult").disabled = true;
    showToast(error.message, true);
  } finally {
    state.busy = false;
    submitButton.disabled = !state.selected;
    submitButton.querySelector("span:first-child").textContent = "Выполнить";
  }
}

async function loadFunctions() {
  try {
    const response = await fetch("/api/functions", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Не удалось прочитать каталог PostgreSQL");
    state.functions = payload.functions;
    renderFunctions();
    setConnection(true, "schnapsen");
    if (state.functions.length) selectFunction(state.functions[0]);
  } catch (error) {
    functionList.innerHTML = `<div class="loading-row">${escapeHtml(error.message)}</div>`;
    setConnection(false);
    showToast(error.message, true);
  }
}

async function checkHealth() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "PostgreSQL недоступен");
    setConnection(true, payload.database);
  } catch {
    setConnection(false);
  }
}

searchInput.addEventListener("input", renderFunctions);
form.addEventListener("submit", executeSelected);
$("#clearResult").addEventListener("click", () => {
  resultOutput.textContent = "Здесь появится JSON-ответ функции.";
  resultOutput.classList.add("empty-result");
  resultOutput.classList.remove("error");
  resultMeta.textContent = "Ожидает вызова";
  $("#copyResult").disabled = true;
});
$("#copyResult").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(resultOutput.textContent);
    showToast("Результат скопирован");
  } catch {
    showToast("Не удалось скопировать результат", true);
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) {
    event.preventDefault();
    searchInput.focus();
  }
});

checkHealth();
loadFunctions();
