const API_BASE = "";

function clearStoredAuth() {
  localStorage.removeItem("userId");
  localStorage.removeItem("userEmail");
}

async function apiFetch(path, options = {}) {
  return fetch(`${API_BASE}${path}`, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body ? {"Content-Type": "application/json"} : {}),
      ...(options.headers || {})
    }
  });
}

function setMessage(elementId, text, type = "") {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = text || "";
  el.className = `message ${type}`.trim();
}

function showTab(tabName) {
  const loginPanel = document.getElementById("loginPanel");
  const registerPanel = document.getElementById("registerPanel");
  const showLoginBtn = document.getElementById("showLoginBtn");
  const showRegisterBtn = document.getElementById("showRegisterBtn");

  if (tabName === "login") {
    loginPanel.classList.remove("hidden");
    registerPanel.classList.add("hidden");
    showLoginBtn.classList.add("active");
    showRegisterBtn.classList.remove("active");
  } else {
    loginPanel.classList.add("hidden");
    registerPanel.classList.remove("hidden");
    showLoginBtn.classList.remove("active");
    showRegisterBtn.classList.add("active");
  }
}

async function register() {
  const email = document.getElementById("registerEmail").value.trim();
  const password = document.getElementById("registerPassword").value;

  const res = await apiFetch("/api/register", {
    method: "POST",
    body: JSON.stringify({ email, password })
  });

  const data = await res.json();
  setMessage("message", data.message || data.error, res.ok ? "success" : "error");

  if (res.ok) {
    showTab("login");
    document.getElementById("loginEmail").value = email;
    document.getElementById("loginPassword").value = "";
  }
}

async function login() {
  const email = document.getElementById("loginEmail").value.trim();
  const password = document.getElementById("loginPassword").value;

  const res = await apiFetch("/api/login", {
    method: "POST",
    body: JSON.stringify({ email, password })
  });

  const data = await res.json();

  if (res.ok) {
    clearStoredAuth();
    window.location.href = "dashboard.html";
    return;
  }

  setMessage("message", data.error || "Login failed.", "error");
}

async function loadDashboard() {
  clearStoredAuth();

  const res = await apiFetch("/api/me");
  if (!res.ok) {
    window.location.href = "index.html";
    return;
  }

  const user = await res.json();
  const emailLabel = document.getElementById("userEmailLabel");
  if (emailLabel) {
    emailLabel.textContent = user.email || "";
  }

  await Promise.all([
    loadSummary(),
    loadTransactions(),
    loadMonthlyChart()
  ]);
}

async function addTransaction() {
  const amount = document.getElementById("amount").value;
  const type = document.getElementById("type").value;
  const category = document.getElementById("category").value.trim();
  const date = document.getElementById("date").value;
  const note = document.getElementById("note").value.trim();

  const res = await apiFetch("/api/transactions", {
    method: "POST",
    body: JSON.stringify({ amount, type, category, date, note })
  });

  const data = await res.json();
  setMessage("dashboardMessage", data.message || data.error, res.ok ? "success" : "error");

  if (res.ok) {
    document.getElementById("amount").value = "";
    document.getElementById("category").value = "";
    document.getElementById("date").value = "";
    document.getElementById("note").value = "";

    await Promise.all([
      loadSummary(),
      loadTransactions(),
      loadMonthlyChart()
    ]);
  }
}

function currentFilters() {
  return {
    type: document.getElementById("filterType")?.value || "",
    category: document.getElementById("filterCategory")?.value.trim() || ""
  };
}

async function loadTransactions() {
  const { type, category } = currentFilters();
  const params = new URLSearchParams();
  if (type) params.set("type", type);
  if (category) params.set("category", category);

  const query = params.toString();
  const res = await apiFetch(`/api/transactions${query ? `?${query}` : ""}`);
  const data = await res.json();

  const list = document.getElementById("transactionList");
  const emptyState = document.getElementById("emptyState");
  list.innerHTML = "";

  if (!Array.isArray(data) || data.length === 0) {
    emptyState.classList.remove("hidden");
    return;
  }

  emptyState.classList.add("hidden");

  data.forEach((item) => {
    const wrapper = document.createElement("div");
    wrapper.className = "transaction-item";

    wrapper.innerHTML = `
      <div class="transaction-main">
        <div class="transaction-topline">
          <span class="badge ${item.type}">${item.type.toUpperCase()}</span>
          <strong>${escapeHtml(item.category)}</strong>
          <span class="muted">${escapeHtml(item.date)}</span>
        </div>
        <div class="muted">${escapeHtml(item.note || "No note")}</div>
      </div>
      <div style="text-align:right;">
        <div class="amount-text">$${Number(item.amount).toFixed(2)}</div>
        <button class="delete-btn" onclick="deleteTransaction(${item.id})">Delete</button>
      </div>
    `;

    list.appendChild(wrapper);
  });
}

async function deleteTransaction(transactionId) {
  const confirmed = window.confirm("Delete this transaction?");
  if (!confirmed) return;

  const res = await apiFetch(`/api/transactions/${transactionId}`, {
    method: "DELETE"
  });

  const data = await res.json();
  setMessage("dashboardMessage", data.message || data.error, res.ok ? "success" : "error");

  if (res.ok) {
    await Promise.all([
      loadSummary(),
      loadTransactions(),
      loadMonthlyChart()
    ]);
  }
}

async function loadSummary() {
  const res = await apiFetch("/api/summary");
  const data = await res.json();

  document.getElementById("income").textContent = `$${Number(data.income || 0).toFixed(2)}`;
  document.getElementById("expense").textContent = `$${Number(data.expense || 0).toFixed(2)}`;
  document.getElementById("balance").textContent = `$${Number(data.balance || 0).toFixed(2)}`;
}

async function loadMonthlyChart() {
  const res = await apiFetch("/api/monthly");
  const rows = await res.json();

  const chart = document.getElementById("chart");
  chart.innerHTML = "";

  if (!Array.isArray(rows) || rows.length === 0) {
    chart.innerHTML = `<div class="empty-state" style="width:100%;">Add transactions to see your monthly chart.</div>`;
    return;
  }

  const maxVal = Math.max(...rows.map(r => Math.max(Number(r.income || 0), Number(r.expense || 0))), 1);

  rows.forEach((row) => {
    const incomeHeight = Math.max(8, (Number(row.income || 0) / maxVal) * 160);
    const expenseHeight = Math.max(8, (Number(row.expense || 0) / maxVal) * 160);

    const group = document.createElement("div");
    group.className = "bar-group";
    group.innerHTML = `
      <div class="bar-stack">
        <div class="bar income" style="height:${incomeHeight}px" title="Income: $${Number(row.income || 0).toFixed(2)}"></div>
        <div class="bar expense" style="height:${expenseHeight}px" title="Expense: $${Number(row.expense || 0).toFixed(2)}"></div>
      </div>
      <div class="bar-label">${escapeHtml(row.month)}</div>
    `;
    chart.appendChild(group);
  });
}

function applyFilters() {
  loadTransactions();
}

function clearFilters() {
  document.getElementById("filterType").value = "";
  document.getElementById("filterCategory").value = "";
  loadTransactions();
}

async function logout() {
  await apiFetch("/api/logout", {
    method: "POST"
  });
  clearStoredAuth();
  window.location.href = "index.html";
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
