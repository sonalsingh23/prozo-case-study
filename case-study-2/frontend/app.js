const form = document.getElementById("upload-form");
const wagesheetInput = document.getElementById("wagesheet");
const pfInput = document.getElementById("pf-ecr");
const esicInput = document.getElementById("esic-ecr");
const runName = document.getElementById("run-name");
const uploadBtn = document.getElementById("upload-btn");
const sampleBtn = document.getElementById("sample-btn");
const formError = document.getElementById("form-error");
const formOk = document.getElementById("form-ok");
const runList = document.getElementById("run-list");
const resultsCard = document.getElementById("results-card");
const resultsBody = document.getElementById("results-body");
const progressBar = document.getElementById("progress-bar");
const progressText = document.getElementById("progress-text");
const xlsxLink = document.getElementById("xlsx-link");
const csvLink = document.getElementById("csv-link");
const healthPill = document.getElementById("health-pill");
const resultsTitle = document.getElementById("results-title");
const summaryRow = document.getElementById("summary-row");
const warningBox = document.getElementById("warning-box");
const statusFilters = document.getElementById("status-filters");
const resultSearch = document.getElementById("result-search");
const refreshBtn = document.getElementById("refresh-btn");

let selectedRunId = localStorage.getItem("prozoEcrRunId");
let pollTimer = null;
let currentRun = null;
let statusFilter = "ALL";

function showError(message) {
  formError.hidden = false;
  formError.textContent = message;
  formOk.hidden = true;
}

function showOk(message) {
  formOk.hidden = false;
  formOk.textContent = message;
  formError.hidden = true;
}

async function checkHealth() {
  try {
    const response = await fetch("/api/health");
    if (!response.ok) throw new Error("down");
    healthPill.textContent = "Server ready";
    healthPill.classList.remove("down");
  } catch {
    healthPill.textContent = "Server unavailable";
    healthPill.classList.add("down");
  }
}

async function loadRuns() {
  const response = await fetch("/api/runs");
  const data = await response.json();
  runList.innerHTML = "";
  if (!data.runs.length) {
    runList.innerHTML = "<p class='muted'>No verification runs yet.</p>";
    return;
  }
  for (const run of data.runs) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `job${run.id === selectedRunId ? " active" : ""}`;
    button.innerHTML = `<span><strong>${run.name}</strong><br><span class="muted">${new Date(run.createdAt).toLocaleString()}</span></span><span class="badge ${run.status}">${run.status}</span>`;
    button.addEventListener("click", () => openRun(run.id));
    runList.appendChild(button);
  }
}

function chip(label, value) {
  return `<span class="chip">${label}: <strong>${value}</strong></span>`;
}

function renderFilters() {
  const options = ["ALL", "ISSUES", "MATCHED", "NAME_MISMATCH", "AMOUNT_MISMATCH", "MISSING"];
  statusFilters.innerHTML = "";
  for (const option of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `filter${statusFilter === option ? " active" : ""}`;
    button.textContent = option.replace("_", " ");
    button.addEventListener("click", () => {
      statusFilter = option;
      renderResults();
    });
    statusFilters.appendChild(button);
  }
}

function rowVisible(employee, query) {
  const haystack = `${employee.name} ${employee.uan} ${employee.ipNumber}`.toLowerCase();
  if (query && !haystack.includes(query)) return false;
  if (statusFilter === "ALL") return true;
  const verdicts = [employee.pf.verdict, employee.esic.verdict];
  if (statusFilter === "ISSUES") return verdicts.some((verdict) => verdict !== "MATCHED");
  return verdicts.includes(statusFilter);
}

function renderResults() {
  if (!currentRun) return;
  resultsCard.hidden = false;
  resultsTitle.textContent = currentRun.name;
  progressBar.style.width = `${currentRun.progress}%`;
  progressText.textContent = currentRun.error
    ? currentRun.error
    : `${currentRun.stage} · ${currentRun.progress}%`;

  const ready = currentRun.status === "COMPLETED" && currentRun.result;
  xlsxLink.href = ready ? `/api/runs/${currentRun.id}/report.xlsx` : "#";
  csvLink.href = ready ? `/api/runs/${currentRun.id}/report.csv` : "#";
  xlsxLink.style.pointerEvents = ready ? "auto" : "none";
  csvLink.style.pointerEvents = ready ? "auto" : "none";

  if (!ready) {
    summaryRow.innerHTML = "";
    warningBox.hidden = true;
    resultsBody.innerHTML = "";
    return;
  }

  const result = currentRun.result;
  summaryRow.innerHTML = [
    chip("PF matched", result.pfSummary.matched),
    chip("PF name mismatch", result.pfSummary.nameMismatch),
    chip("PF amount mismatch", result.pfSummary.amountMismatch),
    chip("PF missing", result.pfSummary.missing),
    chip("PF unverifiable", result.pfSummary.unverifiable),
    chip("PF ambiguous ID", result.pfSummary.ambiguousIdentifier),
    chip("ESIC matched", result.esicSummary.matched),
    chip("ESIC name mismatch", result.esicSummary.nameMismatch),
    chip("ESIC amount mismatch", result.esicSummary.amountMismatch),
    chip("ESIC missing", result.esicSummary.missing),
    chip("ESIC unverifiable", result.esicSummary.unverifiable),
    chip("ESIC ambiguous ID", result.esicSummary.ambiguousIdentifier),
  ].join("");

  const failedChecks = [...result.pfReconciliation, ...result.esicReconciliation].filter((check) => !check.ok);
  const warnings = [...failedChecks.map((check) => `${check.label} did not match the printed total.`), ...result.warnings.map((warning) => warning.message)];
  if (warnings.length) {
    warningBox.hidden = false;
    warningBox.textContent = warnings.join(" ");
  } else {
    warningBox.hidden = true;
  }

  renderFilters();
  const query = resultSearch.value.trim().toLowerCase();
  resultsBody.innerHTML = "";
  for (const employee of result.employees) {
    if (!rowVisible(employee, query)) continue;
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${employee.name}</td>
      <td>${employee.uan || "—"}</td>
      <td><span class="badge ${employee.pf.verdict}">${employee.pf.verdict.replace("_", " ")}</span></td>
      <td>${employee.pf.reason}</td>
      <td>${employee.ipNumber || "—"}</td>
      <td><span class="badge ${employee.esic.verdict}">${employee.esic.verdict.replace("_", " ")}</span></td>
      <td>${employee.esic.reason}</td>
    `;
    resultsBody.appendChild(row);
  }
}

async function openRun(id) {
  selectedRunId = id;
  localStorage.setItem("prozoEcrRunId", id);
  const response = await fetch(`/api/runs/${id}`);
  const data = await response.json();
  if (!response.ok) {
    showError(data.error || "Could not open that run.");
    return;
  }
  currentRun = data.run;
  renderResults();
  await loadRuns();
  if (currentRun.status === "QUEUED" || currentRun.status === "PROCESSING") {
    startPolling();
  } else if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (selectedRunId) void openRun(selectedRunId);
  }, 800);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!wagesheetInput.files[0] || !pfInput.files[0] || !esicInput.files[0]) {
    showError("Please choose the wagesheet, PF ECR, and ESIC ECR.");
    return;
  }
  uploadBtn.disabled = true;
  const body = new FormData();
  body.append("wagesheet", wagesheetInput.files[0]);
  body.append("pfEcr", pfInput.files[0]);
  body.append("esicEcr", esicInput.files[0]);
  if (runName.value.trim()) body.append("name", runName.value.trim());
  try {
    const response = await fetch("/api/runs", { method: "POST", body });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Upload failed.");
    showOk(data.message);
    await openRun(data.runId);
  } catch (error) {
    showError(error.message);
  } finally {
    uploadBtn.disabled = false;
  }
});

sampleBtn.addEventListener("click", async () => {
  sampleBtn.disabled = true;
  try {
    const response = await fetch("/api/runs/sample", { method: "POST" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not start the sample run.");
    showOk(data.message);
    await openRun(data.runId);
  } catch (error) {
    showError(error.message);
  } finally {
    sampleBtn.disabled = false;
  }
});

refreshBtn.addEventListener("click", () => {
  void loadRuns();
  if (selectedRunId) void openRun(selectedRunId);
});
resultSearch.addEventListener("input", renderResults);

awaitHealthAndBoot();

async function awaitHealthAndBoot() {
  await checkHealth();
  await loadRuns();
  if (selectedRunId) await openRun(selectedRunId);
}
