import React, { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabaseClient";

/**
 * Tradephic V1 - Discipline-first local journal + Supabase cloud sync
 * Includes:
 * - localStorage persistence
 * - email magic-link login
 * - auto-load store from Supabase on login
 * - auto-save store to Supabase on changes (debounced)
 * - CONFLICT PROTECTION (optimistic concurrency using stores.updated_at)
 * - Idea Dump (CRUD)
 */

/* ----------------------------- Date helpers ----------------------------- */
function isoTodayLocal() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function startOfWeekISO(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay(); // 0 Sun..6 Sat
  const diffToMonday = (day + 6) % 7; // Mon=0
  dt.setDate(dt.getDate() - diffToMonday);
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function monthKey(isoDate) {
  return isoDate.slice(0, 7); // YYYY-MM
}

function monthLabelFromKey(key) {
  const [y, m] = key.split("-").map(Number);
  const dt = new Date(y, m - 1, 1);
  return dt.toLocaleString(undefined, { month: "long", year: "numeric" });
}

function weekLabelFromStartISO(isoStart) {
  const [y, m, d] = isoStart.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const end = new Date(dt);
  end.setDate(end.getDate() + 6);
  const fmt = (x) =>
    `${String(x.getMonth() + 1).padStart(2, "0")}/${String(x.getDate()).padStart(2, "0")}/${x.getFullYear()}`;
  return `${fmt(dt)} - ${fmt(end)}`;
}

/* ----------------------------- Store / persistence ----------------------------- */
const LS_KEY = "tradephic_v1_store";

function defaultStore() {
  const today = isoTodayLocal();
  return {
    version: 1,
    activeDate: today,
    currentTab: "Today", // Today | Idea Dump | History
    sessions: {
      // [isoDate]: { isClosed: boolean, createdAt, closedAt, trades: [] }
    },
    ideas: [
      // { id, createdAt, updatedAt, text }
    ],
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return defaultStore();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return defaultStore();
    return { ...defaultStore(), ...parsed };
  } catch {
    return defaultStore();
  }
}

function saveState(next) {
  localStorage.setItem(LS_KEY, JSON.stringify(next));
}

/* ----------------------------- History model ----------------------------- */
function buildHistoryModel(store) {
  const byMonth = {};
  const dates = Object.keys(store.sessions || {}).sort((a, b) => (a < b ? 1 : -1));
  for (const iso of dates) {
    const mk = monthKey(iso);
    const wk = startOfWeekISO(iso);
    byMonth[mk] = byMonth[mk] || {};
    byMonth[mk][wk] = byMonth[mk][wk] || [];
    byMonth[mk][wk].push(iso);
  }

  // sort days ascending within week
  for (const mk of Object.keys(byMonth)) {
    for (const wk of Object.keys(byMonth[mk])) {
      byMonth[mk][wk].sort((a, b) => (a < b ? -1 : 1));
    }
  }

  const monthKeys = Object.keys(byMonth).sort((a, b) => (a < b ? 1 : -1));
  return { monthKeys, byMonth };
}

/* ----------------------------- Conflict-safe merge ----------------------------- */
function mergeStoresPreferLocal({ local, cloud }) {
  // Goal: Keep cloud as baseline, overlay local sessions/ideas so user doesn't lose work.
  const merged = { ...defaultStore(), ...cloud };

  // Prefer local metadata if present
  merged.version = local?.version ?? merged.version;
  merged.currentTab = local?.currentTab ?? merged.currentTab;
  merged.activeDate = local?.activeDate ?? merged.activeDate;

  // Sessions: prefer local per date if local has it
  const cloudSessions = cloud?.sessions || {};
  const localSessions = local?.sessions || {};
  const allDates = new Set([...Object.keys(cloudSessions), ...Object.keys(localSessions)]);
  const outSessions = {};
  for (const d of allDates) {
    outSessions[d] = localSessions[d] ?? cloudSessions[d];
  }
  merged.sessions = outSessions;

  // Ideas: union by id, prefer local version if same id
  const cloudIdeas = Array.isArray(cloud?.ideas) ? cloud.ideas : [];
  const localIdeas = Array.isArray(local?.ideas) ? local.ideas : [];
  const map = new Map();
  for (const it of cloudIdeas) if (it?.id) map.set(it.id, it);
  for (const it of localIdeas) if (it?.id) map.set(it.id, it);
  merged.ideas = Array.from(map.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  return merged;
}

/* ----------------------------- Component ----------------------------- */
export default function App() {
  const [store, setStore] = useState(loadState);
  const [tab, setTab] = useState(store.currentTab || "Today");
  const [activeDate, setActiveDate] = useState(store.activeDate || isoTodayLocal());
  const today = isoTodayLocal();

  // Modal system
  const [modal, setModal] = useState(null); // { title, body, actions: [{label,onClick,variant}] }
  function closeModal() {
    setModal(null);
  }
  function openModal(title, body, actions = [{ label: "OK", variant: "primary", onClick: () => closeModal() }]) {
    setModal({ title, body, actions });
  }

  // Persist to localStorage
  useEffect(() => {
    const next = { ...store, currentTab: tab, activeDate };
    saveState(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, tab, activeDate]);

  // Keep store metadata in sync
  useEffect(() => {
    setStore((prev) => ({ ...prev, currentTab: tab, activeDate }));
  }, [tab, activeDate]);

  // Current session (for activeDate)
  const session = store.sessions?.[activeDate] || null;
  const prevDate = useMemo(() => {
    const dt = new Date(activeDate);
    dt.setDate(dt.getDate() - 1);
    const yyyy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    const dd = String(dt.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }, [activeDate]);
  const prevSession = store.sessions?.[prevDate] || null;

  /* ----------------------------- Supabase Auth + Cloud Sync ----------------------------- */
  const [user, setUser] = useState(null);
  const [authEmail, setAuthEmail] = useState("");

  // offline | loading | saving | synced | conflict | error
  const [cloudStatus, setCloudStatus] = useState("offline");

  // used for debounced save
  const saveTimerRef = useRef(null);

  // used for optimistic concurrency
  const cloudUpdatedAtRef = useRef(null); // last known stores.updated_at from server

  // used to avoid saving immediately after we load from cloud
  const suppressNextSaveRef = useRef(false);

  // store latest cloud snapshot for conflict resolution UI
  const lastCloudStoreRef = useRef(null);

  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setUser(data?.session?.user ?? null);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => {
      mounted = false;
      sub?.subscription?.unsubscribe?.();
    };
  }, []);

  async function sendMagicLink() {
    if (!authEmail.trim()) {
      openModal("Email required", "Enter your email, then click Send Login Link.");
      return;
    }

    const { error } = await supabase.auth.signInWithOtp({
      email: authEmail.trim(),
      options: { emailRedirectTo: window.location.origin },
    });

    if (error) {
      openModal("Login failed", error.message);
      return;
    }

    openModal("Check your email", "A login link has been sent. Open it to sign in on this device.");
  }

  async function signOut() {
    await supabase.auth.signOut();
    setCloudStatus("offline");
    cloudUpdatedAtRef.current = null;
    lastCloudStoreRef.current = null;
  }

  async function fetchCloudRow(uid) {
    // returns: { data: storeObj|null, updatedAt: string|null }
    const { data, error } = await supabase.from("stores").select("data, updated_at").eq("user_id", uid).maybeSingle();
    if (error) {
      console.error(error);
      throw error;
    }
    return { data: data?.data ?? null, updatedAt: data?.updated_at ?? null };
  }

  async function loadCloudStore(uid) {
    setCloudStatus("loading");
    try {
      const row = await fetchCloudRow(uid);

      lastCloudStoreRef.current = row.data;
      cloudUpdatedAtRef.current = row.updatedAt;

      if (row.data) {
        suppressNextSaveRef.current = true; // prevent immediate save loop
        setStore(row.data);
        setTab(row.data.currentTab || "Today");
        setActiveDate(row.data.activeDate || isoTodayLocal());
        // release suppression next tick
        setTimeout(() => {
          suppressNextSaveRef.current = false;
        }, 0);
      }

      setCloudStatus("synced");
    } catch (e) {
      setCloudStatus("error");
      openModal("Cloud load failed", e?.message || "Unknown error");
    }
  }

  async function createCloudRowIfMissing(uid, nextStore) {
    // Upsert initial row, then read back updated_at
    const { error: upsertError } = await supabase
      .from("stores")
      .upsert({ user_id: uid, data: nextStore }, { onConflict: "user_id" });

    if (upsertError) throw upsertError;

    const row = await fetchCloudRow(uid);
    cloudUpdatedAtRef.current = row.updatedAt;
    lastCloudStoreRef.current = row.data;
  }

  function openConflictModal({ localStore, cloudStore }) {
    setCloudStatus("conflict");

    openModal(
      "Cloud conflict detected",
      "You changed data on 2 devices/tabs.\n\nChoose what to keep:\n- Keep Cloud: replace this device with cloud version.\n- Keep Local: overwrite cloud with what you have here.\n- Merge: combine (cloud baseline + your local sessions/ideas).",
      [
        {
          label: "Keep Cloud",
          variant: "primary",
          onClick: async () => {
            closeModal();
            if (!cloudStore) return;
            suppressNextSaveRef.current = true;
            setStore(cloudStore);
            setTab(cloudStore.currentTab || "Today");
            setActiveDate(cloudStore.activeDate || isoTodayLocal());
            setTimeout(() => {
              suppressNextSaveRef.current = false;
            }, 0);
            setCloudStatus("synced");
          },
        },
        {
          label: "Keep Local (Overwrite Cloud)",
          variant: "danger",
          onClick: async () => {
            closeModal();
            try {
              setCloudStatus("saving");
              await createCloudRowIfMissing(user.id, localStore);
              // force overwrite (no condition)
              const { error } = await supabase.from("stores").update({ data: localStore }).eq("user_id", user.id);
              if (error) throw error;
              const row = await fetchCloudRow(user.id);
              cloudUpdatedAtRef.current = row.updatedAt;
              lastCloudStoreRef.current = row.data;
              setCloudStatus("synced");
            } catch (e) {
              console.error(e);
              setCloudStatus("error");
              openModal("Overwrite failed", e?.message || "Unknown error");
            }
          },
        },
        {
          label: "Merge",
          variant: "primary",
          onClick: async () => {
            closeModal();
            try {
              const merged = mergeStoresPreferLocal({ local: localStore, cloud: cloudStore || defaultStore() });

              suppressNextSaveRef.current = true;
              setStore(merged);
              setTab(merged.currentTab || "Today");
              setActiveDate(merged.activeDate || isoTodayLocal());
              setTimeout(() => {
                suppressNextSaveRef.current = false;
              }, 0);

              // now overwrite cloud with merged
              setCloudStatus("saving");
              const { error } = await supabase.from("stores").update({ data: merged }).eq("user_id", user.id);
              if (error) throw error;

              const row = await fetchCloudRow(user.id);
              cloudUpdatedAtRef.current = row.updatedAt;
              lastCloudStoreRef.current = row.data;

              setCloudStatus("synced");
            } catch (e) {
              console.error(e);
              setCloudStatus("error");
              openModal("Merge failed", e?.message || "Unknown error");
            }
          },
        },
      ]
    );
  }

  async function saveCloudWithConflictProtection(uid, nextStore) {
    // If we don't know updated_at yet, create row first
    if (!cloudUpdatedAtRef.current) {
      await createCloudRowIfMissing(uid, nextStore);
      return;
    }

    // Optimistic concurrency: update only if updated_at matches what we last saw
    const lastSeenUpdatedAt = cloudUpdatedAtRef.current;

    const { data, error } = await supabase
      .from("stores")
      .update({ data: nextStore })
      .eq("user_id", uid)
      .eq("updated_at", lastSeenUpdatedAt)
      .select("updated_at")
      .maybeSingle();

    if (error) throw error;

    if (!data?.updated_at) {
      // No row updated => conflict
      const cloudRow = await fetchCloudRow(uid);
      lastCloudStoreRef.current = cloudRow.data;
      cloudUpdatedAtRef.current = cloudRow.updatedAt;
      openConflictModal({ localStore: nextStore, cloudStore: cloudRow.data });
      return;
    }

    // Success: refresh updated_at
    cloudUpdatedAtRef.current = data.updated_at;
    lastCloudStoreRef.current = nextStore;
  }

  function scheduleCloudSave(nextStore, uid) {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

    saveTimerRef.current = setTimeout(async () => {
      try {
        setCloudStatus("saving");
        await saveCloudWithConflictProtection(uid, nextStore);
        // if conflict happened, status is already set to conflict
        if (cloudStatus !== "conflict") setCloudStatus("synced");
      } catch (e) {
        console.error(e);
        setCloudStatus("error");
      }
    }, 650);
  }

  // Load from cloud when user logs in
  useEffect(() => {
    if (!user?.id) return;
    loadCloudStore(user.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Save to cloud whenever store changes (only when logged in)
  useEffect(() => {
    if (!user?.id) return;
    if (suppressNextSaveRef.current) return;
    if (cloudStatus === "conflict") return; // wait until user resolves conflict
    scheduleCloudSave(store, user.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, user?.id]);

  /* ----------------------------- Actions: session + trades ----------------------------- */
  function createSession() {
    // discipline warning: require closing yesterday if it exists and not closed
    if (prevSession && prevSession.isClosed === false) {
      openModal("Discipline rule", `You must close yesterday (${prevDate}) before creating ${activeDate}.`, [
        { label: "OK", variant: "primary", onClick: () => closeModal() },
      ]);
      return;
    }

    setStore((prev) => {
      const sessions = { ...(prev.sessions || {}) };
      if (sessions[activeDate]) return prev;

      sessions[activeDate] = {
        isClosed: false,
        createdAt: Date.now(),
        closedAt: null,
        trades: [],
      };
      return { ...prev, sessions };
    });
  }

  function closeSession() {
    if (!session) return;
    setStore((prev) => {
      const sessions = { ...(prev.sessions || {}) };
      const s = sessions[activeDate];
      if (!s || s.isClosed) return prev;
      sessions[activeDate] = { ...s, isClosed: true, closedAt: Date.now() };
      return { ...prev, sessions };
    });
  }

  function exportBackup() {
    const dataStr = JSON.stringify(store, null, 2);
    const blob = new Blob([dataStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tradephic_backup_${isoTodayLocal()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!parsed || typeof parsed !== "object") throw new Error("Invalid file");
        setStore({ ...defaultStore(), ...parsed });
        setTab(parsed.currentTab || "Today");
        setActiveDate(parsed.activeDate || isoTodayLocal());
        openModal("Imported", "Backup imported successfully.");
      } catch (e) {
        openModal("Import failed", e.message || "Invalid JSON file.");
      }
    };
    reader.readAsText(file);
  }

  function resetData() {
    openModal("Reset everything?", "This will delete all local data on this device. (Cloud data stays.)", [
      { label: "Cancel", variant: "ghost", onClick: () => closeModal() },
      {
        label: "Reset",
        variant: "danger",
        onClick: () => {
          setStore(defaultStore());
          setTab("Today");
          setActiveDate(isoTodayLocal());
          closeModal();
        },
      },
    ]);
  }

  /* ----------------------------- UI: Trade form state ----------------------------- */
  const [tradeForm, setTradeForm] = useState({
    symbol: "",
    side: "Long",
    entry: "",
    sl: "",
    tp: "",
    size: "",
    notes: "",
  });

  function updateTradeForm(key, value) {
    setTradeForm((p) => ({ ...p, [key]: value }));
  }

  function addTrade() {
    if (!session) {
      openModal("No session", "Click Create Session on the left first.");
      return;
    }
    if (!tradeForm.symbol.trim() || !tradeForm.notes.trim()) {
      openModal("Required", "Symbol and Notes are required (discipline rule).");
      return;
    }

    const trade = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      symbol: tradeForm.symbol.trim(),
      side: tradeForm.side,
      entry: tradeForm.entry ? Number(tradeForm.entry) : null,
      sl: tradeForm.sl ? Number(tradeForm.sl) : null,
      tp: tradeForm.tp ? Number(tradeForm.tp) : null,
      size: tradeForm.size ? Number(tradeForm.size) : null,
      notes: tradeForm.notes.trim(),
      result: null, // lock after set
    };

    setStore((prev) => {
      const sessions = { ...(prev.sessions || {}) };
      const s = sessions[activeDate];
      if (!s) return prev;
      sessions[activeDate] = { ...s, trades: [...(s.trades || []), trade] };
      return { ...prev, sessions };
    });

    setTradeForm((p) => ({ ...p, symbol: "", entry: "", sl: "", tp: "", size: "", notes: "" }));
  }

  function setTradeResult(tradeId, result) {
    setStore((prev) => {
      const sessions = { ...(prev.sessions || {}) };
      const s = sessions[activeDate];
      if (!s) return prev;

      const trades = (s.trades || []).map((t) => {
        if (t.id !== tradeId) return t;
        if (t.result) return t; // lock
        return { ...t, result };
      });

      sessions[activeDate] = { ...s, trades };
      return { ...prev, sessions };
    });
  }

  /* ----------------------------- Idea Dump (FULL) ----------------------------- */
  const [ideaText, setIdeaText] = useState("");
  const [editingIdeaId, setEditingIdeaId] = useState(null);
  const [editingIdeaText, setEditingIdeaText] = useState("");

  const ideasSorted = useMemo(() => {
    const ideas = Array.isArray(store.ideas) ? store.ideas : [];
    return [...ideas].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, [store.ideas]);

  function addIdea() {
    const text = ideaText.trim();
    if (!text) {
      openModal("Idea required", "Type an idea first, then click Add.");
      return;
    }

    const now = Date.now();
    const idea = { id: crypto.randomUUID(), createdAt: now, updatedAt: now, text };

    setStore((prev) => {
      const ideas = Array.isArray(prev.ideas) ? prev.ideas : [];
      return { ...prev, ideas: [idea, ...ideas] };
    });

    setIdeaText("");
  }

  function startEditIdea(idea) {
    setEditingIdeaId(idea.id);
    setEditingIdeaText(idea.text || "");
  }

  function saveEditIdea() {
    const text = editingIdeaText.trim();
    if (!text) {
      openModal("Idea required", "Idea text cannot be empty.");
      return;
    }

    setStore((prev) => {
      const ideas = Array.isArray(prev.ideas) ? prev.ideas : [];
      const nextIdeas = ideas.map((it) =>
        it.id === editingIdeaId ? { ...it, text, updatedAt: Date.now() } : it
      );
      return { ...prev, ideas: nextIdeas };
    });

    setEditingIdeaId(null);
    setEditingIdeaText("");
  }

  function cancelEditIdea() {
    setEditingIdeaId(null);
    setEditingIdeaText("");
  }

  function deleteIdea(id) {
    openModal("Delete idea?", "This will remove the idea permanently.", [
      { label: "Cancel", variant: "ghost", onClick: () => closeModal() },
      {
        label: "Delete",
        variant: "danger",
        onClick: () => {
          setStore((prev) => {
            const ideas = Array.isArray(prev.ideas) ? prev.ideas : [];
            return { ...prev, ideas: ideas.filter((x) => x.id !== id) };
          });
          closeModal();
        },
      },
    ]);
  }

  /* ----------------------------- History UI model ----------------------------- */
  const historyModel = useMemo(() => buildHistoryModel(store), [store]);

  /* ----------------------------- Styles ----------------------------- */
  const styles = {
    app: {
      minHeight: "100vh",
      background:
        "radial-gradient(1200px 700px at 20% 0%, rgba(255,255,255,0.08), rgba(0,0,0,0)) , #0b0f14",
      color: "rgba(255,255,255,0.92)",
      padding: 18,
      fontFamily: "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial",
    },
    shell: {
      display: "grid",
      gridTemplateColumns: "300px 1fr",
      gap: 14,
      alignItems: "start",
      maxWidth: 1200,
    },
    card: {
      background: "rgba(255,255,255,0.05)",
      border: "1px solid rgba(255,255,255,0.10)",
      borderRadius: 14,
      padding: 14,
      boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
    },
    h1: { fontSize: 16, fontWeight: 700, margin: 0 },
    small: { fontSize: 12, opacity: 0.8 },
    btn: {
      padding: "8px 10px",
      borderRadius: 10,
      border: "1px solid rgba(255,255,255,0.12)",
      background: "rgba(0,0,0,0.25)",
      color: "rgba(255,255,255,0.9)",
      cursor: "pointer",
    },
    btnPrimary: {
      padding: "8px 10px",
      borderRadius: 10,
      border: "1px solid rgba(255,255,255,0.18)",
      background: "rgba(255,255,255,0.12)",
      color: "rgba(255,255,255,0.95)",
      cursor: "pointer",
    },
    btnDanger: {
      padding: "8px 10px",
      borderRadius: 10,
      border: "1px solid rgba(255,80,80,0.35)",
      background: "rgba(255,80,80,0.12)",
      color: "rgba(255,255,255,0.95)",
      cursor: "pointer",
    },
    input: {
      width: "100%",
      padding: 10,
      borderRadius: 10,
      border: "1px solid rgba(255,255,255,0.12)",
      background: "rgba(0,0,0,0.25)",
      color: "rgba(255,255,255,0.92)",
      outline: "none",
    },
    row: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 },
    nav: { display: "flex", gap: 8, justifyContent: "flex-end" },
    tag: {
      display: "inline-block",
      padding: "4px 8px",
      borderRadius: 999,
      border: "1px solid rgba(255,255,255,0.12)",
      background: "rgba(0,0,0,0.20)",
      fontSize: 12,
      opacity: 0.9,
    },
    modalOverlay: {
      position: "fixed",
      inset: 0,
      background: "rgba(0,0,0,0.55)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: 18,
      zIndex: 50,
    },
    modal: {
      width: "100%",
      maxWidth: 560,
      background: "rgba(15,18,25,0.96)",
      border: "1px solid rgba(255,255,255,0.12)",
      borderRadius: 16,
      boxShadow: "0 20px 60px rgba(0,0,0,0.50)",
      overflow: "hidden",
    },
    modalHeader: { padding: 14, borderBottom: "1px solid rgba(255,255,255,0.08)" },
    modalBody: { padding: 14 },
    modalActions: {
      display: "flex",
      justifyContent: "flex-end",
      gap: 10,
      padding: 14,
      borderTop: "1px solid rgba(255,255,255,0.08)",
    },
  };

  function Btn({ children, variant = "ghost", onClick, ...rest }) {
    const style = variant === "primary" ? styles.btnPrimary : variant === "danger" ? styles.btnDanger : styles.btn;
    return (
      <button style={style} onClick={onClick} {...rest}>
        {children}
      </button>
    );
  }

  function cloudStatusLabel(status) {
    if (status === "offline") return "offline";
    if (status === "loading") return "loading…";
    if (status === "saving") return "saving…";
    if (status === "synced") return "synced ✓";
    if (status === "conflict") return "conflict ⚠";
    if (status === "error") return "error ✖";
    return status;
  }

  /* ----------------------------- Render ----------------------------- */
  return (
    <div style={styles.app}>
      <div style={styles.shell}>
        {/* Left sidebar */}
        <div style={styles.card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <div>
              <div style={styles.h1}>Tradephic V1</div>
              <div style={styles.small}>Discipline-first journal</div>
            </div>
            <span style={styles.tag}>{store?.version ? `v${store.version}` : "v1"}</span>
          </div>

          <div style={{ marginTop: 14 }}>
            <div style={styles.small}>Status</div>
            <div style={{ marginTop: 6, display: "flex", gap: 8, alignItems: "center" }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 999,
                  background: "rgba(0,255,120,0.9)",
                  display: "inline-block",
                }}
              />
              <div style={{ fontSize: 13 }}>App is running</div>
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            <div style={styles.small}>Today</div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
              <span style={styles.small}>Active Date</span>
              <span style={{ fontSize: 12 }}>{activeDate}</span>
            </div>
            <div style={{ marginTop: 8 }}>
              <input style={styles.input} type="date" value={activeDate} onChange={(e) => setActiveDate(e.target.value)} />
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            <Btn variant="primary" onClick={createSession}>
              Create Session
            </Btn>
            <div style={{ marginTop: 8 }}>
              <Btn onClick={closeSession} disabled={!session || session?.isClosed}>
                Close Session
              </Btn>
            </div>

            {prevSession && prevSession.isClosed === false && (
              <div style={{ marginTop: 10, fontSize: 12, color: "rgba(255,200,90,0.95)" }}>
                Discipline rule: you must close yesterday ({prevDate}) before creating {activeDate}.
              </div>
            )}
          </div>

          <div style={{ marginTop: 14, display: "flex", gap: 8 }}>
            <Btn onClick={exportBackup}>Export Backup</Btn>
            <label style={{ ...styles.btn, display: "inline-flex", alignItems: "center", gap: 8 }}>
              Import Backup
              <input
                type="file"
                accept="application/json"
                style={{ display: "none" }}
                onChange={(e) => e.target.files?.[0] && importBackup(e.target.files[0])}
              />
            </label>
          </div>

          <div style={{ marginTop: 10 }}>
            <Btn variant="danger" onClick={resetData}>
              Reset Data
            </Btn>
          </div>

          {/* Cloud block */}
          <div style={{ marginTop: 16 }}>
            <div style={styles.small}>Cloud</div>
            <div style={{ fontSize: 12, opacity: 0.85, marginTop: 6 }}>
              {user ? "Signed in" : "Signed out"} • {cloudStatusLabel(cloudStatus)}
            </div>

            {!user ? (
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <input
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="you@email.com"
                  style={{ ...styles.input, padding: 8 }}
                />
                <Btn variant="primary" onClick={sendMagicLink}>
                  Send Link
                </Btn>
              </div>
            ) : (
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
                <div style={{ fontSize: 12, opacity: 0.85, flex: 1 }}>{user.email}</div>
                <Btn onClick={signOut}>Sign out</Btn>
              </div>
            )}

            {cloudStatus === "conflict" && (
              <div style={{ marginTop: 10, fontSize: 12, color: "rgba(255,200,90,0.95)" }}>
                Conflict detected. A modal will guide you to resolve it.
              </div>
            )}
          </div>

          <div style={{ marginTop: 14, fontSize: 12, opacity: 0.75 }}>
            <div>Derived</div>
            <div style={{ marginTop: 6 }}>Month: {monthLabelFromKey(monthKey(activeDate))}</div>
            <div>Week: {weekLabelFromStartISO(startOfWeekISO(activeDate))}</div>
            <div style={{ marginTop: 6 }}>Current Tab: {tab}</div>
          </div>
        </div>

        {/* Main */}
        <div>
          <div style={{ ...styles.card, padding: 12, marginBottom: 14 }}>
            <div style={styles.nav}>
              <Btn variant={tab === "Today" ? "primary" : "ghost"} onClick={() => setTab("Today")}>
                Today
              </Btn>
              <Btn variant={tab === "Idea Dump" ? "primary" : "ghost"} onClick={() => setTab("Idea Dump")}>
                Idea Dump
              </Btn>
              <Btn variant={tab === "History" ? "primary" : "ghost"} onClick={() => setTab("History")}>
                History
              </Btn>
            </div>
          </div>

          {/* TODAY */}
          {tab === "Today" && (
            <div style={styles.card}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <div>
                  <div style={styles.h1}>Today — Discipline Log</div>
                  <div style={styles.small}>Active date: {activeDate}</div>
                </div>
                <span style={styles.tag}>{activeDate === today ? "Today" : "Past/Future"}</span>
              </div>

              <div style={{ marginTop: 14 }}>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Log a trade (friction enforced)</div>

                <div style={styles.row}>
                  <div>
                    <div style={styles.small}>Symbol</div>
                    <input
                      style={styles.input}
                      value={tradeForm.symbol}
                      onChange={(e) => updateTradeForm("symbol", e.target.value)}
                      placeholder="e.g. EURUSD"
                    />
                  </div>
                  <div>
                    <div style={styles.small}>Side</div>
                    <select style={styles.input} value={tradeForm.side} onChange={(e) => updateTradeForm("side", e.target.value)}>
                      <option>Long</option>
                      <option>Short</option>
                    </select>
                  </div>
                  <div>
                    <div style={styles.small}>Entry</div>
                    <input style={styles.input} value={tradeForm.entry} onChange={(e) => updateTradeForm("entry", e.target.value)} placeholder="number" />
                  </div>
                </div>

                <div style={{ ...styles.row, marginTop: 10 }}>
                  <div>
                    <div style={styles.small}>SL</div>
                    <input style={styles.input} value={tradeForm.sl} onChange={(e) => updateTradeForm("sl", e.target.value)} placeholder="number" />
                  </div>
                  <div>
                    <div style={styles.small}>TP</div>
                    <input style={styles.input} value={tradeForm.tp} onChange={(e) => updateTradeForm("tp", e.target.value)} placeholder="number" />
                  </div>
                  <div>
                    <div style={styles.small}>Size</div>
                    <input style={styles.input} value={tradeForm.size} onChange={(e) => updateTradeForm("size", e.target.value)} placeholder="number" />
                  </div>
                </div>

                <div style={{ marginTop: 10 }}>
                  <div style={styles.small}>Notes (required)</div>
                  <textarea
                    style={{ ...styles.input, minHeight: 90, resize: "vertical" }}
                    value={tradeForm.notes}
                    onChange={(e) => updateTradeForm("notes", e.target.value)}
                    placeholder="What was your plan? What rule are you following?"
                  />
                </div>

                <div style={{ marginTop: 10 }}>
                  <Btn variant="primary" onClick={addTrade}>
                    Add Trade
                  </Btn>
                  {!session && (
                    <span style={{ marginLeft: 10, fontSize: 12, opacity: 0.75 }}>No session yet. Click Create Session on the left.</span>
                  )}
                </div>
              </div>

              <div style={{ marginTop: 18 }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>Trades (results lock after set)</div>
                <div style={{ marginTop: 10 }}>
                  {!session?.trades?.length ? (
                    <div style={{ fontSize: 12, opacity: 0.75 }}>No trades logged for this session.</div>
                  ) : (
                    <div style={{ display: "grid", gap: 10 }}>
                      {session.trades.map((t) => (
                        <div key={t.id} style={{ ...styles.card, padding: 12 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                            <div style={{ fontWeight: 700 }}>
                              {t.symbol} — {t.side}
                            </div>
                            <span style={styles.tag}>{t.result ? `Result: ${t.result}` : "Result: unset"}</span>
                          </div>
                          <div style={{ marginTop: 8, fontSize: 12, opacity: 0.85 }}>
                            Entry: {t.entry ?? "—"} • SL: {t.sl ?? "—"} • TP: {t.tp ?? "—"} • Size: {t.size ?? "—"}
                          </div>
                          <div style={{ marginTop: 8, fontSize: 12, opacity: 0.9 }}>{t.notes}</div>

                          <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
                            <Btn variant="primary" onClick={() => setTradeResult(t.id, "Win")} disabled={!!t.result}>
                              Win
                            </Btn>
                            <Btn variant="primary" onClick={() => setTradeResult(t.id, "Loss")} disabled={!!t.result}>
                              Loss
                            </Btn>
                            <Btn variant="primary" onClick={() => setTradeResult(t.id, "BE")} disabled={!!t.result}>
                              BE
                            </Btn>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* IDEA DUMP */}
          {tab === "Idea Dump" && (
            <div style={styles.card}>
              <div style={styles.h1}>Idea Dump</div>
              <div style={{ marginTop: 8, fontSize: 12, opacity: 0.75 }}>
                Dump ideas here. They sync to cloud. You can edit/delete later.
              </div>

              <div style={{ marginTop: 12 }}>
                <div style={styles.small}>New idea</div>
                <textarea
                  style={{ ...styles.input, minHeight: 90, resize: "vertical" }}
                  value={ideaText}
                  onChange={(e) => setIdeaText(e.target.value)}
                  placeholder="Write an idea… (features, rules, UX, improvements, etc.)"
                />
                <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
                  <Btn variant="primary" onClick={addIdea}>
                    Add Idea
                  </Btn>
                  <Btn onClick={() => setIdeaText("")}>Clear</Btn>
                </div>
              </div>

              <div style={{ marginTop: 18 }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>Saved ideas</div>

                {!ideasSorted.length ? (
                  <div style={{ marginTop: 10, fontSize: 12, opacity: 0.75 }}>No ideas yet.</div>
                ) : (
                  <div style={{ marginTop: 10, display: "grid", gap: 10 }}>
                    {ideasSorted.map((idea) => (
                      <div key={idea.id} style={{ ...styles.card, padding: 12 }}>
                        {editingIdeaId === idea.id ? (
                          <>
                            <div style={styles.small}>Edit idea</div>
                            <textarea
                              style={{ ...styles.input, minHeight: 90, resize: "vertical", marginTop: 8 }}
                              value={editingIdeaText}
                              onChange={(e) => setEditingIdeaText(e.target.value)}
                            />
                            <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
                              <Btn variant="primary" onClick={saveEditIdea}>
                                Save
                              </Btn>
                              <Btn onClick={cancelEditIdea}>Cancel</Btn>
                              <Btn variant="danger" onClick={() => deleteIdea(idea.id)}>
                                Delete
                              </Btn>
                            </div>
                          </>
                        ) : (
                          <>
                            <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                              <div style={{ fontSize: 12, opacity: 0.75 }}>
                                {new Date(idea.createdAt || Date.now()).toLocaleString()}
                              </div>
                              <div style={{ display: "flex", gap: 8 }}>
                                <Btn onClick={() => startEditIdea(idea)}>Edit</Btn>
                                <Btn variant="danger" onClick={() => deleteIdea(idea.id)}>
                                  Delete
                                </Btn>
                              </div>
                            </div>
                            <div style={{ marginTop: 8, fontSize: 13, whiteSpace: "pre-wrap" }}>{idea.text}</div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* HISTORY */}
          {tab === "History" && (
            <div style={styles.card}>
              <div style={styles.h1}>History</div>
              <div style={{ marginTop: 10, fontSize: 12, opacity: 0.75 }}>Grouped Month → Weeks → Days</div>

              <div style={{ marginTop: 14, display: "grid", gap: 12 }}>
                {!historyModel.monthKeys.length ? (
                  <div style={{ fontSize: 12, opacity: 0.75 }}>No sessions yet.</div>
                ) : (
                  historyModel.monthKeys.map((mk) => (
                    <div key={mk} style={{ ...styles.card, padding: 12 }}>
                      <div style={{ fontWeight: 800 }}>{monthLabelFromKey(mk)}</div>
                      <div style={{ marginTop: 10, display: "grid", gap: 10 }}>
                        {Object.keys(historyModel.byMonth[mk])
                          .sort((a, b) => (a < b ? 1 : -1))
                          .map((wk) => (
                            <div key={wk} style={{ ...styles.card, padding: 12 }}>
                              <div style={{ fontWeight: 700 }}>{weekLabelFromStartISO(wk)}</div>
                              <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
                                {historyModel.byMonth[mk][wk].map((d) => (
                                  <button
                                    key={d}
                                    onClick={() => {
                                      setActiveDate(d);
                                      setTab("Today");
                                    }}
                                    style={styles.btn}
                                  >
                                    {d}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal */}
      {modal && (
        <div style={styles.modalOverlay} onClick={closeModal}>
          <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div style={styles.modalHeader}>
              <div style={{ fontWeight: 800 }}>{modal.title}</div>
            </div>
            <div style={styles.modalBody}>
              <div style={{ fontSize: 13, opacity: 0.9, whiteSpace: "pre-wrap" }}>{modal.body}</div>
            </div>
            <div style={styles.modalActions}>
              {modal.actions.map((a, idx) => (
                <Btn key={idx} variant={a.variant || "ghost"} onClick={a.onClick}>
                  {a.label}
                </Btn>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
