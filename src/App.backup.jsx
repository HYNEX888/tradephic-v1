import { useEffect, useMemo, useState } from "react";

const APP_KEY = "tradephic_v1_storage";

const DEFAULT_STORE = {
  sessionsByDate: {},     // { "YYYY-MM-DD": { id, ... } }
  tradesBySessionId: {},  // { "sessionId": [trade, trade] }
  ideas: [],
};

function loadState() {
  try {
    const raw = localStorage.getItem(APP_KEY);
    if (!raw) return DEFAULT_STORE;

    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_STORE,
      ...parsed,
      sessionsByDate: parsed?.sessionsByDate || {},
      tradesBySessionId: parsed?.tradesBySessionId || {},
      ideas: parsed?.ideas || [],
    };
  } catch (e) {
    console.error("Failed to load state:", e);
    return DEFAULT_STORE;
  }
}

function saveState(next) {
  try {
    localStorage.setItem(APP_KEY, JSON.stringify(next));
  } catch (e) {
    console.error("Failed to save state:", e);
  }
}

// YYYY-MM-DD in local time (NOT UTC)
function isoTodayLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Given YYYY-MM-DD, return YYYY-MM-DD for Monday of that week (local)
function startOfWeekISO(isoDate) {
  const d = new Date(isoDate + "T00:00:00");
  const dow = d.getDay(); // 0 Sun .. 6 Sat
  const diff = (dow === 0 ? -6 : 1) - dow; // shift to Monday
  d.setDate(d.getDate() + diff);

  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function monthKey(isoDate) {
  return isoDate.slice(0, 7); // YYYY-MM
}

function monthLabelFromKey(key) {
  const [y, m] = key.split("-").map(Number);
  const name = new Date(y, m - 1, 1).toLocaleString(undefined, { month: "long" });
  return `${name} ${y}`;
}

function weekLabelFromStartISO(weekStartISO) {
  const start = new Date(weekStartISO + "T00:00:00");
  const end = new Date(start);
  end.setDate(end.getDate() + 6);

  const fmt = (x) =>
    `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;

  return `${fmt(start)} → ${fmt(end)}`;
}

function Modal({ title, children, onClose, actions }) {
  return (
    <div style={styles.modalBackdrop}>
      <div style={styles.modal}>
        <div style={styles.modalHeader}>
          <div style={styles.modalTitle}>{title}</div>
        </div>
        <div style={styles.modalBody}>{children}</div>
        <div style={styles.modalActions}>
          {actions}
          <button style={styles.btn} onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [store, setStore] = useState(loadState);
  const [tab, setTab] = useState("Today"); // Today | Idea Dump | History
  const [activeDate, setActiveDate] = useState(isoTodayLocal());

  // persist
  useEffect(() => {
    saveState(store);
  }, [store]);

  const today = isoTodayLocal();

  // minimal “app is running” + uses your helpers so we know file compiles
  const activeWeekStart = useMemo(() => startOfWeekISO(activeDate), [activeDate]);
  const activeMonth = useMemo(() => monthKey(activeDate), [activeDate]);

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <div style={styles.brand}>Tradephic V1</div>

        <div style={styles.nav}>
          {["Today", "Idea Dump", "History"].map((t) => (
            <button
              key={t}
              style={{ ...styles.tabBtn, ...(tab === t ? styles.tabBtnActive : null) }}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div style={styles.card}>
        <div style={styles.row}>
          <div>
            <div style={styles.label}>Status</div>
            <div style={styles.value}>✅ App is running</div>
          </div>

          <div>
            <div style={styles.label}>Today</div>
            <div style={styles.value}>{today}</div>
          </div>

          <div>
            <div style={styles.label}>Active Date</div>
            <input
              style={styles.input}
              value={activeDate}
              onChange={(e) => setActiveDate(e.target.value)}
              placeholder="YYYY-MM-DD"
            />
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          <div style={styles.label}>Derived</div>
          <div style={styles.value}>
            Month: <b>{monthLabelFromKey(activeMonth)}</b> — Week: <b>{weekLabelFromStartISO(activeWeekStart)}</b>
          </div>
        </div>

        <div style={{ marginTop: 16 }}>
          <div style={styles.label}>Current Tab</div>
          <div style={styles.value}>{tab}</div>
        </div>
      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    background: "#0b0d12",
    color: "#e9edf5",
    padding: 18,
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  brand: { fontSize: 18, fontWeight: 800, letterSpacing: 0.3 },
  nav: { display: "flex", gap: 8 },
  tabBtn: {
    background: "transparent",
    border: "1px solid rgba(255,255,255,0.16)",
    color: "#e9edf5",
    padding: "8px 10px",
    borderRadius: 10,
    cursor: "pointer",
  },
  tabBtnActive: {
    border: "1px solid rgba(255,255,255,0.38)",
    background: "rgba(255,255,255,0.08)",
  },
  card: {
    border: "1px solid rgba(255,255,255,0.12)",
    background: "rgba(255,255,255,0.04)",
    borderRadius: 16,
    padding: 14,
  },
  row: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 },
  label: { opacity: 0.7, fontSize: 12, marginBottom: 6 },
  value: { fontSize: 14 },
  input: {
    width: "100%",
    background: "rgba(255,255,255,0.06)",
    border: "1px solid rgba(255,255,255,0.16)",
    color: "#e9edf5",
    padding: "8px 10px",
    borderRadius: 10,
    outline: "none",
  },

  modalBackdrop: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.55)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  modal: {
    width: "min(520px, 100%)",
    background: "#0f1320",
    border: "1px solid rgba(255,255,255,0.12)",
    borderRadius: 16,
    overflow: "hidden",
  },
  modalHeader: { padding: 12, borderBottom: "1px solid rgba(255,255,255,0.10)" },
  modalTitle: { fontWeight: 800 },
  modalBody: { padding: 12 },
  modalActions: {
    padding: 12,
    borderTop: "1px solid rgba(255,255,255,0.10)",
    display: "flex",
    justifyContent: "flex-end",
    gap: 8,
  },
  btn: {
    background: "rgba(255,255,255,0.08)",
    border: "1px solid rgba(255,255,255,0.18)",
    color: "#e9edf5",
    padding: "8px 10px",
    borderRadius: 10,
    cursor: "pointer",
  },
};
