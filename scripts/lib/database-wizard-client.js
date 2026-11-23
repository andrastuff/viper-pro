const token = new URLSearchParams(location.hash.slice(1)).get("setup");
const form = document.querySelector("#postgres");
const fields = document.querySelector("#fields");
const apply = document.querySelector("#apply");
const sqlite = document.querySelector("#sqlite");
const status = document.querySelector("#status");

async function request(path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(path, { headers, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || "Permintaan gagal.");
  return data;
}

function input() {
  const values = new FormData(form);
  return { ...Object.fromEntries(values), ssl: values.has("ssl") };
}

async function waitForAccount() {
  const info = await request("/status");
  if (info.next) { location.replace(info.next); return; }
  setTimeout(() => { void waitForAccount().catch(showError); }, 1000);
}

function showError(error) {
  status.textContent = error.message;
}

async function submit(path) {
  const local = path === "/sqlite";
  if (!local && !form.reportValidity()) return;
  const values = local ? {} : input();
  fields.disabled = true;
  apply.disabled = true;
  sqlite.disabled = true;
  status.textContent = local ? "Menyiapkan penyimpanan lokal…" : path === "/test" ? "Menguji koneksi…" : "Menyiapkan skema PostgreSQL…";
  try {
    await request(path, values);
    if (path === "/test") {
      status.textContent = "Koneksi berhasil. Anda bisa menggunakan database ini.";
      apply.disabled = false;
    } else {
      form.reset();
      status.textContent = "Database siap. Membuka langkah akun…";
      void waitForAccount().catch(showError);
      return;
    }
  } catch (error) {
    showError(error);
  }
  fields.disabled = false;
  sqlite.disabled = false;
}

async function initialize() {
  if (!token) throw new Error("Buka tautan lengkap dari terminal Viper.");
  const info = await request("/status");
  if (info.selected) {
    status.textContent = "Database siap. Membuka langkah akun…";
    return waitForAccount();
  }
  fields.disabled = false;
  sqlite.disabled = false;
}

form.addEventListener("submit", (event) => { event.preventDefault(); void submit("/test"); });
form.addEventListener("input", () => { apply.disabled = true; status.textContent = ""; });
apply.addEventListener("click", () => { void submit("/apply"); });
sqlite.addEventListener("click", () => { void submit("/sqlite"); });
void initialize().catch(showError);
