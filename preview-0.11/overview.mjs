const STATES = Object.freeze({
  current: "Актуально",
  stale: "Устарело",
  unsupported: "Не поддерживается",
  unavailable: "Недоступно",
  unconfirmed: "Не подтверждено",
});

const SOURCES = Object.freeze({
  demo: { label: "DEMO · демонстрационный пример", modeLabel: "DEMO · пример" },
  "file-import": { label: "Ручной импорт JSON", modeLabel: "ИМПОРТ · локальный файл" },
});

const DEMO_HARDWARE = Object.freeze({
  cpu: "Intel Core i5-12400 · DEMO",
  ram: "32 ГБ · DEMO",
  nic: "Realtek RTL8125 · 2.5GbE · DEMO",
  storage: "SHR-1 · 3 × 6 ТБ · DEMO",
});

const FIELDS = Object.freeze(["cpu", "ram", "nic", "storage"]);
const FIELD_LABELS = Object.freeze({
  cpu: "Процессор",
  ram: "Оперативная память",
  nic: "Сеть",
  storage: "Накопители",
});

function validMode(mode) {
  return Object.hasOwn(SOURCES, mode) ? mode : null;
}

function displayValue(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return null;
  return trimmed;
}

function isIPv4Address(value) {
  const octets = value.split(".");
  return octets.length === 4 && octets.every((part) =>
    /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function isIPv6Address(candidate) {
  let address = candidate;
  const zoneAt = address.indexOf("%");
  if (zoneAt !== -1) {
    const zone = address.slice(zoneAt + 1);
    if (!/^[A-Za-z0-9_.-]+$/.test(zone)) return false;
    address = address.slice(0, zoneAt);
  }
  if (address.includes(".")) {
    const lastColon = address.lastIndexOf(":");
    if (lastColon < 0) return false;
    const ipv4 = address.slice(lastColon + 1);
    if (!isIPv4Address(ipv4)) return false;
    const octets = ipv4.split(".").map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    address = address.slice(0, lastColon + 1) + high + ":" + low;
  }
  const compressedParts = address.split("::");
  if (compressedParts.length > 2) return false;
  const compressed = compressedParts.length === 2;
  const groups = (compressed ? compressedParts.join(":") : address)
    .split(":").filter(Boolean);
  if (groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return false;
  return compressed ? groups.length < 8 : groups.length === 8;
}

function privacySafeValue(field, value) {
  if (!value || field !== "nic") return value;
  return value
    .replace(/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi, "MAC скрыт")
    .replace(/(?<![0-9a-z])([0-9a-z_.:%-]*:[0-9a-z_.:%-]+)(?![0-9a-z])/gi,
      (candidate) => isIPv6Address(candidate) ? "IP скрыт" : candidate)
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "IP скрыт");
}
function trustedTimestamp(value) {
  if (typeof value !== "string" || value.length > 40) return null;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? millis : null;
}

function fieldState(value, mode, sampledAt, now, staleAfterMs) {
  if (!value) return "unavailable";
  if (mode === "demo" || sampledAt === null) return "unconfirmed";
  return now - sampledAt > staleAfterMs ? "stale" : "current";
}

function statusObject(state) {
  return { state, label: STATES[state] };
}

export function buildOverviewModel({
  mode = "demo",
  report = null,
  validated = false,
  trustedSampledAt = null,
  now = Date.now(),
  staleAfterMs = 120000,
} = {}) {
  const sourceMode = validMode(mode);
  if (!sourceMode) {
    return {
      mode: "unsupported",
      modeLabel: "Источник не поддерживается",
      sourceLabel: "Источник не поддерживается",
      overall: statusObject("unsupported"),
      freshness: "Время не подтверждено",
      cards: Object.fromEntries(FIELDS.map((field) => [
        field,
        { value: "Не определено", status: statusObject("unavailable") },
      ])),
      diagnostic: {
        value: "Источник не поддерживается",
        status: statusObject("unsupported"),
      },
      arcVersion: statusObject("unconfirmed"),
      temperature: statusObject("unconfirmed"),
      smart: statusObject("unsupported"),
    };
  }

  const modeInfo = SOURCES[sourceMode];
  const hasReport = report && typeof report === "object"
    && !Array.isArray(report) && report.hardware
    && typeof report.hardware === "object" && !Array.isArray(report.hardware);
  const sampledAt = trustedTimestamp(trustedSampledAt);
  const timeTrusted = sampledAt !== null && sampledAt <= now;
  const effectiveSampledAt = timeTrusted ? sampledAt : null;
  const hardware = sourceMode === "demo"
    ? DEMO_HARDWARE
    : hasReport ? report.hardware : {};

  const cards = Object.fromEntries(FIELDS.map((field) => {
    const value = privacySafeValue(field, displayValue(hardware[field]));
    const state = fieldState(value, sourceMode, effectiveSampledAt, now, staleAfterMs);
    return [field, {
      value: value || "Не определено",
      status: statusObject(state),
    }];
  }));

  let diagnostic;
  if (sourceMode === "demo") {
    diagnostic = {
      value: "Диагностика не запускалась",
      status: statusObject("unconfirmed"),
    };
  } else if (hasReport && validated) {
    diagnostic = {
      value: "Структура JSON проверена",
      status: statusObject("current"),
    };
  } else if (!hasReport) {
    diagnostic = {
      value: "Отчёт ещё не загружен",
      status: statusObject("unavailable"),
    };
  } else {
    diagnostic = {
      value: "Проверка структуры не подтверждена",
      status: statusObject("unconfirmed"),
    };
  }

  const dataStates = Object.values(cards).map((card) => card.status.state);
  const overallState = dataStates.includes("stale") ? "stale"
    : dataStates.includes("unconfirmed") ? "unconfirmed"
      : dataStates.includes("unavailable") ? "unavailable"
        : dataStates.includes("current") ? "current" : "unconfirmed";
  const freshness = effectiveSampledAt === null
    ? "Время не подтверждено"
    : new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(effectiveSampledAt);

  return {
    mode: sourceMode,
    modeLabel: modeInfo.modeLabel,
    sourceLabel: modeInfo.label,
    overall: statusObject(overallState),
    freshness,
    sampledAt: effectiveSampledAt,
    cards,
    diagnostic,
    arcVersion: statusObject("unconfirmed"),
    temperature: statusObject("unconfirmed"),
    smart: statusObject("unsupported"),
  };
}

const ELEMENTS = Object.freeze({
  mode: "overview-mode",
  overallStatus: "overview-overall-status",
  freshness: "overview-freshness",
  sourceStatus: "overview-source-status",
  sourceValue: "overview-source-value",
  sourceDetail: "overview-source-detail",
  diagnosticStatus: "overview-diagnostic-status",
  diagnosticValue: "overview-diagnostic-value",
  arcVersion: "overview-arc-version",
  cpuStatus: "overview-cpu-status",
  cpuValue: "overview-cpu-value",
  cpuTemperature: "overview-cpu-temperature",
  ramStatus: "overview-ram-status",
  ramValue: "overview-ram-value",
  ramDetail: "overview-ram-detail",
  nicStatus: "overview-nic-status",
  nicValue: "overview-nic-value",
  storageStatus: "overview-storage-status",
  storageValue: "overview-storage-value",
  smartStatus: "overview-smart-status",
});

function setStatus(element, status) {
  if (!element) return;
  element.textContent = status.label;
  element.dataset.state = status.state;
}

export function renderOverview(model, documentObject = globalThis.document) {
  if (!documentObject) return false;
  const get = (id) => documentObject.getElementById(id);
  const mode = get(ELEMENTS.mode);
  if (mode) {
    mode.textContent = model.modeLabel;
    mode.dataset.mode = model.mode;
  }
  setStatus(get(ELEMENTS.overallStatus), model.overall);
  const freshness = get(ELEMENTS.freshness);
  if (freshness) freshness.textContent = model.freshness;

  const mapping = [
    ["cpu", ELEMENTS.cpuStatus, ELEMENTS.cpuValue],
    ["ram", ELEMENTS.ramStatus, ELEMENTS.ramValue],
    ["nic", ELEMENTS.nicStatus, ELEMENTS.nicValue],
    ["storage", ELEMENTS.storageStatus, ELEMENTS.storageValue],
  ];
  for (const [field, statusId, valueId] of mapping) {
    const card = model.cards[field];
    const status = get(statusId);
    const value = get(valueId);
    if (value) value.textContent = card.value;
    setStatus(status, card.status);
  }

  setStatus(get(ELEMENTS.diagnosticStatus), model.diagnostic.status);
  const diagnostic = get(ELEMENTS.diagnosticValue);
  if (diagnostic) diagnostic.textContent = model.diagnostic.value;
  const arc = get(ELEMENTS.arcVersion);
  if (arc) arc.textContent = model.arcVersion.label;
  const temperature = get(ELEMENTS.cpuTemperature);
  if (temperature) temperature.textContent = model.temperature.label;
  const smart = get(ELEMENTS.smartStatus);
  if (smart) smart.textContent = model.smart.label;

  const sourceStatus = get(ELEMENTS.sourceStatus);
  setStatus(sourceStatus, model.overall);
  const sourceValue = get(ELEMENTS.sourceValue);
  if (sourceValue) sourceValue.textContent = model.sourceLabel;
  const sourceDetail = get(ELEMENTS.sourceDetail);
  if (sourceDetail) sourceDetail.textContent = model.freshness;
  return true;
}

export function bindOverview({
  document: documentObject = globalThis.document,
  now = () => Date.now(),
} = {}) {
  if (!documentObject) return false;
  const sourceSelect = documentObject.getElementById("diagnosticSource");
  let currentReport = null;
  let validated = false;
  let trustedSampledAt = null;

  const setData = (mode, report = null, options = {}) => {
    const selectedMode = validMode(mode) || "unsupported";
    currentReport = report;
    validated = options.validated === true;
    trustedSampledAt = typeof options.trustedSampledAt === "string"
      ? options.trustedSampledAt : null;
    const model = buildOverviewModel({
      mode: selectedMode,
      report: currentReport,
      validated,
      trustedSampledAt,
      now: now(),
    });
    renderOverview(model, documentObject);
    return model;
  };

  if (sourceSelect) {
    sourceSelect.addEventListener("change", () => {
      setData(sourceSelect.value, null);
    });
  }
  globalThis.NasShellSetOverviewData = setData;
  setData(sourceSelect?.value || "demo", null);
  return true;
}

if (typeof document !== "undefined") {
  bindOverview();
}
