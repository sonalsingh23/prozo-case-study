const form = document.getElementById("upload-form");
const fileInput = document.getElementById("file-input");
const dropzone = document.getElementById("dropzone");
const fileSummary = document.getElementById("file-summary");
const fileList = document.getElementById("file-list");
const formError = document.getElementById("form-error");
const formOk = document.getElementById("form-ok");
const jobList = document.getElementById("job-list");
const resultsCard = document.getElementById("results-card");
const resultsBody = document.getElementById("results-body");
const progressBar = document.getElementById("progress-bar");
const progressText = document.getElementById("progress-text");
const csvLink = document.getElementById("csv-link");
const jobName = document.getElementById("job-name");
const uploadBtn = document.getElementById("upload-btn");
const healthPill = document.getElementById("health-pill");
const resultsTitle = document.getElementById("results-title");
const summaryRow = document.getElementById("summary-row");
const statusFilters = document.getElementById("status-filters");
const resultSearch = document.getElementById("result-search");

let selectedJobId = localStorage.getItem("prozoJobId");
let pollTimer = null;
let currentJob = null;
let statusFilter = "ALL";

fileInput.addEventListener("change", updateFileSummary);
["dragenter", "dragover"].forEach((eventName) => {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.add("drag");
  });
});
["dragleave", "drop"].forEach((eventName) => {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.remove("drag");
  });
});
dropzone.addEventListener("drop", (event) => {
  fileInput.files = event.dataTransfer.files;
  updateFileSummary();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  hideMessages();
  if (!fileInput.files.length) {
    showError("Please choose at least one JPG or PNG photo.");
    return;
  }

  const data = new FormData();
  for (const file of fileInput.files) data.append("images", file);
  if (jobName.value.trim()) data.append("name", jobName.value.trim());

  uploadBtn.disabled = true;
  uploadBtn.textContent = "Uploading…";
  try {
    const response = await fetch("/api/jobs", { method: "POST", body: data });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Upload failed.");
    selectedJobId = payload.jobId;
    localStorage.setItem("prozoJobId", selectedJobId);
    form.reset();
    updateFileSummary();
    showOk(payload.message || "Upload received. Processing continues in the background.");
    await refreshJobs();
    await loadJob(selectedJobId);
  } catch (error) {
    showError(error.message);
  } finally {
    uploadBtn.disabled = false;
    uploadBtn.textContent = "Start extraction";
  }
});

document.getElementById("refresh-btn").addEventListener("click", () => {
  void refreshJobs();
  if (selectedJobId) void loadJob(selectedJobId);
});

resultSearch.addEventListener("input", () => {
  if (currentJob) renderResults(currentJob);
});

function updateFileSummary() {
  const files = [...fileInput.files];
  fileSummary.textContent = files.length
    ? `${files.length} file${files.length === 1 ? "" : "s"} selected.`
    : "No files selected.";
  fileList.hidden = files.length === 0;
  fileList.innerHTML = files
    .slice(0, 12)
    .map((file) => `<li>${escapeHtml(file.name)}</li>`)
    .join("");
  if (files.length > 12) {
    fileList.innerHTML += `<li>and ${files.length - 12} more…</li>`;
  }
}

function showError(message) {
  formError.hidden = false;
  formError.textContent = message;
}

function showOk(message) {
  formOk.hidden = false;
  formOk.textContent = message;
}

function hideMessages() {
  formError.hidden = true;
  formError.textContent = "";
  formOk.hidden = true;
  formOk.textContent = "";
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

async function refreshJobs() {
  const response = await fetch("/api/jobs");
  const payload = await response.json();
  jobList.innerHTML = "";
  if (!payload.jobs.length) {
    jobList.innerHTML = `<p class="muted">No batches yet. Upload photos to start.</p>`;
    return;
  }
  for (const job of payload.jobs) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `job${job.id === selectedJobId ? " active" : ""}`;
    item.innerHTML = `<span><strong>${escapeHtml(job.name || "Untitled batch")}</strong><br><small>${job.processedImages}/${job.totalImages} processed · ${escapeHtml(job.status)}</small></span><small>${new Date(job.createdAt).toLocaleString()}</small>`;
    item.addEventListener("click", () => {
      selectedJobId = job.id;
      localStorage.setItem("prozoJobId", selectedJobId);
      statusFilter = "ALL";
      void loadJob(job.id);
      void refreshJobs();
    });
    jobList.appendChild(item);
  }
}

async function loadJob(jobId) {
  const response = await fetch(`/api/jobs/${jobId}`);
  const payload = await response.json();
  if (!response.ok) {
    resultsCard.hidden = true;
    return;
  }
  currentJob = payload.job;
  resultsCard.hidden = false;
  renderResults(currentJob);

  if (currentJob.status === "PENDING" || currentJob.status === "PROCESSING") startPolling(jobId);
  else stopPolling();
}

function renderResults(job) {
  csvLink.href = `/api/jobs/${job.id}/csv`;
  resultsTitle.textContent = job.name || "Untitled batch";
  const pct = job.totalImages ? Math.round((job.processedImages / job.totalImages) * 100) : 0;
  progressBar.style.width = `${pct}%`;
  progressText.textContent = `${job.processedImages} of ${job.totalImages} images processed · ${job.status}`;

  const counts = countStatuses(job.images);
  summaryRow.innerHTML = [
    chip("Total", job.totalImages),
    chip("Success", counts.SUCCESS || 0),
    chip("Flagged", flaggedCount(counts)),
    chip("Errors", counts.ERROR || 0),
  ].join("");

  const statuses = ["ALL", ...Object.keys(counts)];
  statusFilters.innerHTML = statuses
    .map((status) => {
      const label = status === "ALL" ? `All (${job.images.length})` : `${status} (${counts[status]})`;
      return `<button type="button" class="filter${statusFilter === status ? " active" : ""}" data-status="${status}">${label}</button>`;
    })
    .join("");
  statusFilters.querySelectorAll(".filter").forEach((button) => {
    button.addEventListener("click", () => {
      statusFilter = button.dataset.status;
      renderResults(job);
    });
  });

  const query = resultSearch.value.trim().toLowerCase();
  const rows = job.images.filter((image) => {
    if (statusFilter !== "ALL" && image.status !== statusFilter) return false;
    if (!query) return true;
    const haystack = `${image.fileName} ${image.result?.awbNumber || ""} ${image.status}`.toLowerCase();
    return haystack.includes(query);
  });

  if (!rows.length) {
    resultsBody.innerHTML = `<tr><td colspan="9" class="muted">No rows match this filter.</td></tr>`;
    return;
  }

  resultsBody.innerHTML = rows.map((image) => `
    <tr>
      <td><img class="thumb" src="/api/jobs/${job.id}/images/${image.id}" alt="" /></td>
      <td>${escapeHtml(image.fileName)}</td>
      <td><span class="badge ${escapeHtml(image.status)}">${escapeHtml(image.status)}</span></td>
      <td>${escapeHtml(image.result?.awbNumber || "—")}</td>
      <td>${escapeHtml(image.result?.weight || "—")}</td>
      <td>${escapeHtml(image.result?.length || "—")}</td>
      <td>${escapeHtml(image.result?.breadth || "—")}</td>
      <td>${escapeHtml(image.result?.height || "—")}</td>
      <td>${escapeHtml(image.errorMessage || "")}</td>
    </tr>
  `).join("");
}

function countStatuses(images) {
  return images.reduce((counts, image) => {
    counts[image.status] = (counts[image.status] || 0) + 1;
    return counts;
  }, {});
}

function flaggedCount(counts) {
  return ["NO_PARCEL", "MULTIPLE_PARCELS", "PARTIAL_PARCEL", "BLOCKED_LABEL", "UNREADABLE_LABEL"]
    .reduce((total, status) => total + (counts[status] || 0), 0);
}

function chip(label, value) {
  return `<span class="chip"><strong>${value}</strong> ${label}</span>`;
}

function startPolling(jobId) {
  stopPolling();
  pollTimer = setInterval(() => {
    void loadJob(jobId);
    void refreshJobs();
  }, 1500);
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

void checkHealth();
void refreshJobs();
if (selectedJobId) void loadJob(selectedJobId);
