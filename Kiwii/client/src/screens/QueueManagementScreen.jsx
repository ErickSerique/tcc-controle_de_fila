/**
 * screens/QueueManagementScreen.jsx
 *
 * Kiwii Design System v3.0 — Painel do Host / Atendente
 * Unifica:
 * - Alta 2: Fechamento de dia protegido com validação de fila vazia e relatório pós-encerramento
 * - Alta 5: Multi-guichê com seleção e reivindicação de guichê individual por operador
 * - Alta 8: Trancamento/destrancamento de fila em tempo real com banner visual
 * - Média 1: Rechamada com RecallModal integrado ao guichê
 * - Média 4/6: Auditoria de logs e histórico de sessões
 * - Média 5: Adição manual com campos customizados
 */
import { useState, useEffect } from "react";
import {
  ArrowLeft,
  Monitor,
  History,
  ScrollText,
  AlertTriangle,
  X,
  Inbox,
  Volume2,
  Check,
  ClipboardList,
  RotateCcw,
  Plus,
  Download,
  Loader2,
  Lock,
  Unlock,
  Building,
  UserCheck,
  Users,
  AlertCircle,
  FileText,
} from "lucide-react";
import socket from "../lib/socket";
import { apiFetch } from "../lib/api";
import { useAuth } from "../hooks/useAuth";
import QRDisplay from "../components/QRDisplay";
import Modal from "../components/Modal";
import RecallModal from "../components/RecallModal";
import LogsModal from "../components/LogsModal";
import HistoryModal from "../components/HistoryModal";
import CustomFieldInput, { validateCustomFields } from "../components/CustomFieldInput";
import { exportToCSV, exportToExcel, exportToPDF, exportToJSON } from "../lib/export";

const PRIORITY_OPTIONS = [
  { value: 3, label: "Alta", color: "var(--danger)" },
  { value: 2, label: "Média", color: "var(--warn)" },
  { value: 1, label: "Baixa", color: "var(--success)" },
];
const getPriorityColor = (p) =>
  p === 3 ? "var(--danger)" : p === 2 ? "var(--warn)" : "var(--success)";

const STATUS_BADGE = {
  served: { label: "Atendido", Icon: Check, color: "var(--success)", bg: "var(--success-glow)" },
  removed_by_host: { label: "Removido", Icon: X, color: "var(--danger)", bg: "var(--danger-glow)" },
  left_voluntarily: { label: "Saiu", Icon: RotateCcw, color: "var(--warn)", bg: "var(--warn-glow)" },
};

const QueueManagementScreen = ({ roomCode, room: roomProp, onCloseDay, onBack }) => {
  const { user, activeOrg } = useAuth();
  const staff = {
    name: user?.profile?.name ?? user?.email ?? "Operador",
    role: activeOrg?.role ?? "operator",
  };
  const canViewLogs = staff.role === "owner" || staff.role === "admin";

  const [currentRoom, setCurrentRoom] = useState(roomProp || null);
  const [queue, setQueue] = useState([]);
  const [archive, setArchive] = useState([]);
  const [counters, setCounters] = useState(
    roomProp?.counters?.length ? roomProp.counters : [{ id: "default", name: "Guichê Único" }]
  );
  const [counterClaims, setCounterClaims] = useState({});

  const getSavedCounter = () => {
    try {
      const raw = localStorage.getItem(`kiwii_counter_${roomCode}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const saveCounter = (counter) => {
    try {
      if (counter) {
        localStorage.setItem(`kiwii_counter_${roomCode}`, JSON.stringify(counter));
      } else {
        localStorage.removeItem(`kiwii_counter_${roomCode}`);
      }
    } catch {}
  };

  const [myCounter, setMyCounter] = useState(() => getSavedCounter()); // { id, name }
  const [counterModalOpen, setCounterModalOpen] = useState(false);
  const [occupiedNotice, setOccupiedNotice] = useState(null);
  const [showOperatorsModal, setShowOperatorsModal] = useState(false);

  const [locked, setLocked] = useState(!!roomProp?.locked);

  const [manualModal, setManualModal] = useState(false);
  const [manualError, setManualError] = useState("");
  const [manualForm, setManualForm] = useState({
    name: "",
    category: roomProp?.categories?.[0]?.name || "",
  });
  const [manualCustom, setManualCustom] = useState({});

  // Modais de encerramento seguro (Alta 2)
  const [confirmCloseModalOpen, setConfirmCloseModalOpen] = useState(false);
  const [closeDayModal, setCloseDayModal] = useState(false);
  const [closingDay, setClosingDay] = useState(false);
  const [report, setReport] = useState(null);

  const [recallTarget, setRecallTarget] = useState(null);
  const [detailTicket, setDetailTicket] = useState(null);
  const [logsModalOpen, setLogsModalOpen] = useState(false);
  const [logs, setLogs] = useState([]);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyData, setHistoryData] = useState([]);

  const [callLoading, setCallLoading] = useState(false);
  const [error, setError] = useState("");

  // Carrega informações da sala caso não tenham sido passadas diretamente por props
  useEffect(() => {
    if (!currentRoom && roomCode) {
      apiFetch(`/api/rooms/${roomCode}`)
        .then((data) => {
          setCurrentRoom(data);
          if (data.counters?.length) setCounters(data.counters);
          setLocked(!!data.locked);
          setManualForm((f) => ({ ...f, category: data.categories?.[0]?.name || "" }));
        })
        .catch((err) => setError(err.message));
    }
  }, [currentRoom, roomCode]);

  // ── Socket Events ───────────────────────────────────────────
  useEffect(() => {
    const joinRoom = () => {
      if (!socket.auth?.token) return;
      const saved = getSavedCounter();
      socket.emit("host:join", { roomCode, preferredCounterId: saved?.id });
    };

    if (socket.connected) joinRoom();
    socket.on("connect", joinRoom);

    const handleQueue = ({ roomCode: rc, queue: q }) => {
      if (rc?.toUpperCase() === roomCode?.toUpperCase()) setQueue([...q]);
    };
    const handleArchive = ({ roomCode: rc, archive: a }) => {
      if (rc?.toUpperCase() === roomCode?.toUpperCase()) setArchive([...a]);
    };
    const handleCounters = ({ roomCode: rc, counterClaims: claims }) => {
      if (rc?.toUpperCase() === roomCode?.toUpperCase()) setCounterClaims(claims || {});
    };
    const handleRoomStatus = ({ roomCode: rc, locked: isLocked }) => {
      if (rc?.toUpperCase() === roomCode?.toUpperCase()) setLocked(!!isLocked);
    };
    const handleYouAre = ({ counters: roomCounters, claimedCounterId, claimedCounterName }) => {
      if (roomCounters?.length) setCounters(roomCounters);
      if (claimedCounterId) {
        const counterObj = { id: claimedCounterId, name: claimedCounterName };
        setMyCounter(counterObj);
        saveCounter(counterObj);
        setCounterModalOpen(false);
      } else {
        const saved = getSavedCounter();
        const stillValid = saved && roomCounters?.some((c) => c.id === saved.id);
        if (stillValid) {
          socket.emit("host:claim_counter", { roomCode, counterId: saved.id });
        } else if (roomCounters?.length > 1) {
          setCounterModalOpen(true);
        }
      }
    };
    const handleCounterClaimed = ({ counterId, counterName }) => {
      const counterObj = { id: counterId, name: counterName };
      setMyCounter(counterObj);
      saveCounter(counterObj);
      setCounterModalOpen(false);
    };
    const handleCounterOccupied = ({ message }) => {
      setOccupiedNotice(message);
      saveCounter(null);
      setMyCounter(null);
      setCounterModalOpen(true);
    };
    const handleSocketError = ({ message }) => setError(message);

    socket.on("queue_update", handleQueue);
    socket.on("archive_update", handleArchive);
    socket.on("counters_update", handleCounters);
    socket.on("room_status", handleRoomStatus);
    socket.on("you_are", handleYouAre);
    socket.on("counter_claimed", handleCounterClaimed);
    socket.on("counter_occupied", handleCounterOccupied);
    socket.on("error", handleSocketError);

    return () => {
      socket.off("connect", joinRoom);
      socket.off("queue_update", handleQueue);
      socket.off("archive_update", handleArchive);
      socket.off("counters_update", handleCounters);
      socket.off("room_status", handleRoomStatus);
      socket.off("you_are", handleYouAre);
      socket.off("counter_claimed", handleCounterClaimed);
      socket.off("counter_occupied", handleCounterOccupied);
      socket.off("error", handleSocketError);
    };
  }, [roomCode, user?.id]);

  // ── Ações de Fila e Guichê ──────────────────────────────────
  const claimCounterAction = (counterId) => {
    socket.emit("host:claim_counter", { roomCode, counterId });
  };

  const toggleLock = () => {
    socket.emit("host:toggle_lock", { roomCode, locked: !locked });
  };

  const callNext = () => {
    if (queue.length === 0 || callLoading) return;
    if (!myCounter) {
      if (counters.length > 1) {
        setCounterModalOpen(true);
      }
      setError("Você não possui um guichê atribuído nesta sala para chamar clientes.");
      return;
    }
    setCallLoading(true);
    socket.emit("host:call_next", { roomCode });
    setTimeout(() => setCallLoading(false), 600);
  };

  const callSpecificTicket = (token) => {
    if (!myCounter) {
      if (counters.length > 1) {
        setCounterModalOpen(true);
      }
      setError("Você não possui um guichê atribuído nesta sala para chamar clientes.");
      return;
    }
    socket.emit("host:call_specific", { roomCode, token });
  };

  const confirmServed = (token) => socket.emit("host:confirm_served", { roomCode, token });
  const removeTicket = (token) => socket.emit("host:remove", { roomCode, token });
  const changePriority = (token, priority) =>
    socket.emit("host:priority", { roomCode, token, priority });

  const addManual = () => {
    setManualError("");
    if (!manualForm.name.trim()) {
      setManualError("Informe o nome do cliente.");
      return;
    }
    if (currentRoom?.customFields?.length > 0) {
      const err = validateCustomFields(currentRoom.customFields, manualCustom);
      if (err) {
        setManualError(err);
        return;
      }
    }

    socket.emit("host:add_manual", {
      roomCode,
      name: manualForm.name.trim(),
      category: manualForm.category,
      customData: manualCustom,
    });
    setManualForm({ name: "", category: currentRoom?.categories?.[0]?.name || "" });
    setManualCustom({});
    setManualModal(false);
    setManualError("");
  };

  const handleRecall = (token, mode, counter, category) => {
    if (mode === "counter" && !myCounter && !counter) {
      if (counters.length > 1) {
        setCounterModalOpen(true);
      }
      setError("Você não possui um guichê atribuído nesta sala para chamar clientes.");
      return;
    }
    socket.emit("host:recall", {
      roomCode,
      token,
      mode,
      counter: counter || myCounter?.name,
      category,
    });
  };

  const fetchLogs = async () => {
    try {
      const targetOrgId = currentRoom?.orgId || activeOrg?.id;
      const data = await apiFetch(`/api/rooms/${roomCode}/logs`, {
        orgId: targetOrgId,
      });
      setLogs(data.logs || []);
      setLogsModalOpen(true);
    } catch (err) {
      setError(err.message);
    }
  };

  const fetchHistory = async () => {
    try {
      const targetOrgId = currentRoom?.orgId || activeOrg?.id;
      const data = await apiFetch("/api/rooms/meta/history", { orgId: targetOrgId });
      setHistoryData(data.history || []);
      setHistoryModalOpen(true);
    } catch (err) {
      setError(err.message);
    }
  };

  const openMonitor = () => window.open(`/monitor/${roomCode}`, "_blank");

  // ── Fechamento Seguro do Dia (Alta 2) ────────────────────────
  const calledTickets = archive.filter((t) => t.status === "called");
  const registryTickets = archive.filter((t) =>
    ["served", "removed_by_host", "left_voluntarily"].includes(t.status)
  );
  const totalWait = queue.reduce((s, t) => s + (t.tma || 5), 0);
  const formatWait = (mins) => (mins === 0 ? "Agora" : `~${mins}min`);
  const categories = Array.isArray(currentRoom?.categories) ? currentRoom.categories : [];

  const getTicketCustomFields = (ticket) => {
    if (!ticket) return [];
    if (Array.isArray(ticket.customDataEntries) && ticket.customDataEntries.length > 0) {
      return ticket.customDataEntries
        .filter((e) => e.value !== null && e.value !== undefined && String(e.value).trim() !== "")
        .map((e) => ({
          id: e.id || e.label,
          label: e.label,
          value: typeof e.value === "boolean" ? (e.value ? "Sim" : "Não") : String(e.value),
        }));
    }
    if (ticket.customData && typeof ticket.customData === "object") {
      return Object.entries(ticket.customData)
        .filter(([, val]) => val !== null && val !== undefined && String(val).trim() !== "")
        .map(([key, val]) => {
          const fieldDef = currentRoom?.customFields?.find((f) => f.id === key);
          return {
            id: key,
            label: fieldDef?.label || key,
            value: typeof val === "boolean" ? (val ? "Sim" : "Não") : String(val),
          };
        });
    }
    return [];
  };

  const canCloseDay = queue.length === 0 && calledTickets.length === 0;

  const handleExecuteCloseDay = async () => {
    setClosingDay(true);
    try {
      const data = await apiFetch(`/api/rooms/${roomCode}/close`, { method: "POST" });
      setReport(data.report);
      setConfirmCloseModalOpen(false);
      setCloseDayModal(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setClosingDay(false);
    }
  };

  return (
    <div
      style={{
        minHeight: "100dvh",
        background: "var(--bg)",
        padding: "16px 16px 84px",
        maxWidth: "1040px",
        margin: "0 auto",
      }}
    >
      {/* ── Top Bar ── */}
      <div
        className="animate-fade"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "16px",
          paddingTop: "8px",
          flexWrap: "wrap",
          gap: "12px",
        }}
      >
        <div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              marginBottom: "4px",
              flexWrap: "wrap",
            }}
          >
            <span className="display" style={{ fontSize: "17px", fontWeight: 800 }}>
              Kiwi<span style={{ color: "var(--accent)" }}>i</span>
            </span>
            <span className="tag">HOST</span>
            <span
              className="tag"
              style={{
                background: "var(--surface-hover)",
                color: "var(--text-muted)",
                borderColor: "var(--border)",
              }}
            >
              {staff.name} · {staff.role === "admin" || staff.role === "owner" ? "Admin" : "Operador"}
            </span>

            {/* Contador de Operadores Ativos (Item 6) */}
            <button
              className="btn btn-secondary"
              onClick={() => setShowOperatorsModal(true)}
              style={{
                padding: "4px 10px",
                fontSize: "12px",
                gap: "5px",
                background: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--text)",
                fontWeight: 600,
              }}
              title="Ver operadores e guichês ativos na sala"
            >
              <Users size={13} color="var(--primary)" />
              <span>{Object.keys(counterClaims).length} operador{Object.keys(counterClaims).length !== 1 ? "es" : ""}</span>
            </button>

            {/* Guichê Indicador / Seletor (Alta 5) */}
            {counters.length > 1 && (
              <button
                className="btn"
                onClick={() => setCounterModalOpen(true)}
                style={{
                  padding: "4px 10px",
                  fontSize: "12px",
                  gap: "6px",
                  background: myCounter ? "var(--surface)" : "var(--warn-glow)",
                  borderColor: myCounter ? "var(--border)" : "var(--warn)",
                  color: myCounter ? "var(--text)" : "var(--warn)",
                  fontWeight: 600,
                }}
              >
                <Building size={13} />
                {myCounter ? `Seu Guichê: ${myCounter.name}` : "⚠️ Selecionar Guichê"}
              </button>
            )}
          </div>
          <div style={{ fontSize: "14px", color: "var(--text-muted)" }}>{currentRoom?.name || "Sala"}</div>
        </div>

        <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn" onClick={onBack} style={{ padding: "7px 14px", fontSize: "13px" }}>
            <ArrowLeft size={14} /> Início
          </button>
          <div
            className="card"
            style={{ padding: "8px 16px", display: "flex", alignItems: "center", gap: "8px" }}
          >
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--accent)" }} />
            <span
              className="mono"
              style={{
                fontSize: "14px",
                color: "var(--accent)",
                fontWeight: 600,
                letterSpacing: "0.15em",
              }}
            >
              {roomCode}
            </span>
          </div>

          <button className="btn" onClick={openMonitor} style={{ padding: "7px 14px", fontSize: "13px" }}>
            <Monitor size={14} /> Monitor
          </button>

          <button className="btn" onClick={fetchHistory} style={{ padding: "7px 14px", fontSize: "13px" }}>
            <History size={14} /> Histórico
          </button>

          {canViewLogs && (
            <button className="btn" onClick={fetchLogs} style={{ padding: "7px 14px", fontSize: "13px" }}>
              <ScrollText size={14} /> Logs
            </button>
          )}

          {/* Botão Trancar / Destrancar Fila (Alta 8) */}
          <button
            className="btn"
            onClick={toggleLock}
            style={{
              padding: "7px 14px",
              fontSize: "13px",
              gap: "6px",
              background: locked ? "var(--warn-glow)" : "transparent",
              borderColor: locked ? "var(--warn)" : "var(--border)",
              color: locked ? "var(--warn)" : "var(--text)",
              fontWeight: locked ? 700 : 500,
            }}
          >
            {locked ? (
              <>
                <Unlock size={14} /> Destrancar Fila
              </>
            ) : (
              <>
                <Lock size={14} /> Trancar Fila
              </>
            )}
          </button>

          {/* Botão Encerrar Dia (Alta 2) */}
          <button
            className="btn"
            onClick={() => setConfirmCloseModalOpen(true)}
            style={{
              padding: "7px 14px",
              fontSize: "13px",
              color: "var(--danger)",
              borderColor: "var(--danger-glow)",
              background: "transparent",
            }}
          >
            Encerrar Dia
          </button>
        </div>
      </div>

      {/* ── Aviso de Fila Trancada (Alta 8) ── */}
      {locked && (
        <div
          className="animate-fade"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "10px",
            background: "rgba(245, 158, 11, 0.12)",
            border: "1px solid var(--warn)",
            borderRadius: "8px",
            padding: "12px 18px",
            color: "var(--warn)",
            fontSize: "13px",
            marginBottom: "16px",
          }}
        >
          <Lock size={16} style={{ flexShrink: 0 }} />
          <div>
            <strong>Fila trancada:</strong> Novos clientes não podem entrar via aplicativo ou QR Code.
            Novas senhas manuais ainda podem ser inseridas pelo balcão.
          </div>
        </div>
      )}

      {/* ── Aviso de Guichê Ocupado / Modo Visualizador (Prioridades 3 e 4) ── */}
      {occupiedNotice && (
        <div
          className="animate-fade"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px",
            background: "rgba(245, 158, 11, 0.12)",
            border: "1px solid var(--warn)",
            borderRadius: "8px",
            padding: "12px 18px",
            color: "var(--warn)",
            fontSize: "13px",
            marginBottom: "16px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <AlertCircle size={17} style={{ flexShrink: 0 }} />
            <span>{occupiedNotice}</span>
          </div>
          <button
            onClick={() => setOccupiedNotice(null)}
            style={{ background: "transparent", border: "none", color: "inherit", cursor: "pointer", padding: "4px" }}
            title="Fechar aviso"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {error && (
        <div
          className="animate-fade"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            background: "var(--danger-glow)",
            border: "1px solid var(--danger-glow)",
            borderRadius: "8px",
            padding: "10px 16px",
            color: "var(--danger)",
            fontSize: "13px",
            marginBottom: "16px",
            justifyContent: "space-between",
          }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <AlertTriangle size={15} /> {error}
          </span>
          <button
            onClick={() => setError("")}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--danger)",
              cursor: "pointer",
              display: "flex",
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* ── Estatísticas do Dia ── */}
      <div
        className="animate-fade kiwii-stats-grid"
        style={{
          marginBottom: "20px",
        }}
      >
        {[
          { label: "Na Fila", value: queue.length, color: "var(--accent)" },
          { label: "Em Atendim.", value: calledTickets.length, color: "var(--info)" },
          {
            label: "Atendidos Hoje",
            value: registryTickets.filter((t) => t.status === "served").length,
            color: "var(--success)",
          },
          { label: "Espera Máx", value: formatWait(totalWait), color: "var(--warn)" },
        ].map((s) => (
          <div key={s.label} className="card" style={{ padding: "14px", textAlign: "center" }}>
            <div
              className="mono"
              style={{
                fontSize: "10px",
                color: "var(--text-muted)",
                marginBottom: "6px",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              {s.label}
            </div>
            <div className="mono" style={{ fontSize: "22px", fontWeight: 800, color: s.color }}>
              {s.value}
            </div>
          </div>
        ))}
      </div>

      {/* ── QR Code + Ações de chamada ── */}
      <div
        className="animate-fade kiwii-qr-actions-grid"
        style={{
          marginBottom: "20px",
        }}
      >
        <div
          className="card"
          style={{
            padding: "16px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "8px",
          }}
        >
          <QRDisplay code={roomCode} size={110} />
          <span
            className="mono"
            style={{ fontSize: "10px", color: "var(--text-muted)", letterSpacing: "0.08em" }}
          >
            QR DA SALA
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px", justifyContent: "center" }}>
          {/* Card do Guichê do Operador (Alta 5) */}
          <div
            className="card"
            style={{
              padding: "12px 16px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "10px",
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <UserCheck size={16} color="var(--accent)" />
              <span style={{ fontSize: "13px" }}>
                Operando no guichê:{" "}
                <strong style={{ color: "var(--text)" }}>
                  {myCounter?.name || (counters.length === 1 ? counters[0].name : "Nenhum guichê selecionado")}
                </strong>
              </span>
            </div>
            {counters.length > 1 && (
              <button
                className="btn"
                onClick={() => setCounterModalOpen(true)}
                style={{ padding: "6px 12px", fontSize: "12px" }}
              >
                Trocar Guichê
              </button>
            )}
          </div>

          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <button
              className="btn btn-primary"
              onClick={callNext}
              disabled={queue.length === 0 || callLoading}
              style={{ flex: "1 1 180px", fontSize: "15px", minHeight: "48px", fontWeight: 700 }}
            >
              {callLoading ? (
                <>
                  <Loader2 size={16} className="spin" /> Chamando...
                </>
              ) : (
                <>
                  <Volume2 size={17} /> Chamar Próximo
                </>
              )}
            </button>
            <button
              className="btn"
              onClick={() => {
                setManualError("");
                setManualModal(true);
              }}
              style={{ flex: "1 1 170px", fontSize: "13px", minHeight: "48px", padding: "0 18px" }}
            >
              <Plus size={15} /> Adicionar Manualmente
            </button>
          </div>
        </div>
      </div>

      {/* ── Fila Ativa ── */}
      <div className="card animate-fade" style={{ overflow: "hidden", marginBottom: "20px" }}>
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid var(--border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <h3 style={{ fontSize: "15px" }}>Fila Ativa</h3>
          <span className="tag">{queue.length} aguardando</span>
        </div>

        {queue.length === 0 ? (
          <div style={{ padding: "40px", textAlign: "center", color: "var(--text-muted)" }}>
            <Inbox size={32} style={{ marginBottom: "10px", opacity: 0.6 }} />
            <div style={{ fontWeight: 600 }}>Fila vazia</div>
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--border)" }}>
                  {["#", "Nome", "Categoria", "Prioridade", "Espera Est.", "Ações"].map((h) => (
                    <th
                      key={h}
                      className="mono"
                      style={{
                        padding: "10px 14px",
                        textAlign: "left",
                        fontSize: "10px",
                        color: "var(--text-muted)",
                        textTransform: "uppercase",
                        letterSpacing: "0.08em",
                        fontWeight: 500,
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {queue.map((t, i) => {
                  const extraFields = getTicketCustomFields(t);
                  return (
                  <tr
                    key={t.token}
                    className="animate-slide"
                    style={{
                      borderBottom: "1px solid var(--border)",
                      animationDelay: `${i * 0.03}s`,
                      background: i === 0 ? "var(--accent-light)" : "transparent",
                    }}
                  >
                    <td style={{ padding: "12px 14px" }}>
                      <span
                        className="mono"
                        style={{
                          fontSize: "15px",
                          fontWeight: 700,
                          color: i === 0 ? "var(--accent)" : "var(--text-muted)",
                        }}
                      >
                        {t.code || t.ticketNumber ? `#${t.code || t.ticketNumber}` : t.position}
                      </span>
                    </td>
                    <td style={{ padding: "12px 14px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          onClick={() => setDetailTicket(t)}
                          style={{
                            background: "transparent",
                            border: "none",
                            padding: 0,
                            margin: 0,
                            font: "inherit",
                            fontWeight: 600,
                            fontSize: "14px",
                            color: "var(--text)",
                            cursor: "pointer",
                            textAlign: "left",
                            textDecoration: "underline",
                            textDecorationColor: "var(--border)",
                            textUnderlineOffset: "3px",
                          }}
                          title="Clique para ver dados preenchidos pelo cliente"
                        >
                          {t.name}
                        </button>
                        {extraFields.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setDetailTicket(t)}
                            className="tag"
                            style={{
                              fontSize: "10px",
                              cursor: "pointer",
                              background: "var(--primary-muted)",
                              color: "var(--primary)",
                              borderColor: "var(--primary-muted)",
                              gap: "4px",
                            }}
                            title="Ver dados do check-in"
                          >
                            <FileText size={10} /> {extraFields.length} {extraFields.length === 1 ? "dado" : "dados"}
                          </button>
                        )}
                        {t.manual && (
                          <span className="tag" style={{ fontSize: "10px" }}>
                            Manual
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: "12px 14px" }}>
                      <span style={{ fontSize: "13px", color: "var(--text-muted)" }}>{t.category}</span>
                    </td>
                    <td style={{ padding: "12px 14px" }}>
                      <select
                        className="mono"
                        value={t.priority}
                        onChange={(e) => changePriority(t.token, parseInt(e.target.value, 10))}
                        style={{
                          background: "var(--surface)",
                          border: `1px solid ${getPriorityColor(t.priority)}`,
                          color: getPriorityColor(t.priority),
                          borderRadius: "6px",
                          padding: "4px 8px",
                          fontSize: "12px",
                          cursor: "pointer",
                          outline: "none",
                        }}
                      >
                        {PRIORITY_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ padding: "12px 14px" }}>
                      <span className="mono" style={{ fontSize: "13px", color: "var(--warn)" }}>
                        {formatWait(t.estimatedWait || 0)}
                      </span>
                    </td>
                    <td style={{ padding: "12px 14px" }}>
                      <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                        <button
                          className="btn"
                          onClick={() => callSpecificTicket(t.token)}
                          style={{ padding: "8px 12px", fontSize: "12px" }}
                        >
                          Chamar
                        </button>
                        <button
                          className="btn"
                          onClick={() => removeTicket(t.token)}
                          style={{ padding: "8px 10px", color: "var(--danger)", borderColor: "var(--danger-glow)" }}
                          aria-label="Remover"
                        >
                          <X size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Em Atendimento ── */}
      {calledTickets.length > 0 && (
        <div className="card animate-fade" style={{ overflow: "hidden", marginBottom: "20px" }}>
          <div
            style={{
              padding: "16px 20px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <h3 style={{ fontSize: "15px", display: "flex", alignItems: "center", gap: "8px" }}>
              <Volume2 size={16} color="var(--info)" /> Em Atendimento
            </h3>
            <span className="tag" style={{ background: "var(--accent-light)", color: "var(--info)" }}>
              {calledTickets.length}
            </span>
          </div>
          <div style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: "10px" }}>
            {calledTickets.map((t) => {
              const extraFields = getTicketCustomFields(t);
              return (
              <div
                key={t.token}
                className="animate-slide"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "12px",
                  padding: "12px 16px",
                  borderRadius: "10px",
                  background: "var(--surface-hover)",
                  border: "1px solid var(--border)",
                }}
              >
                <div style={{ flex: "1 1 220px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    {(t.code || t.ticketNumber) && (
                      <span className="mono" style={{ fontSize: "14px", fontWeight: 700, color: "var(--info)" }}>
                        #{t.code || t.ticketNumber}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setDetailTicket(t)}
                      style={{
                        background: "transparent",
                        border: "none",
                        padding: 0,
                        margin: 0,
                        font: "inherit",
                        fontWeight: 600,
                        fontSize: "14px",
                        color: "var(--text)",
                        cursor: "pointer",
                        textDecoration: "underline",
                        textDecorationColor: "var(--border)",
                        textUnderlineOffset: "3px",
                      }}
                      title="Clique para ver detalhes do cliente"
                    >
                      {t.name}
                    </button>
                    {extraFields.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setDetailTicket(t)}
                        className="tag"
                        style={{ fontSize: "10px", cursor: "pointer", gap: "4px" }}
                      >
                        <FileText size={10} /> Ver dados
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: "11px", color: "var(--text-muted)", marginTop: "2px" }}>
                    {t.category} · {t.counter || "Balcão"}
                  </div>
                  {extraFields.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "6px" }}>
                      {extraFields.map((f) => (
                        <span
                          key={f.id}
                          style={{
                            fontSize: "11px",
                            background: "var(--surface)",
                            border: "1px solid var(--border)",
                            borderRadius: "6px",
                            padding: "2px 8px",
                            color: "var(--text-secondary)",
                          }}
                        >
                          <strong style={{ color: "var(--text)" }}>{f.label}:</strong> {f.value}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  className="btn"
                  onClick={() => confirmServed(t.token)}
                  style={{
                    background: "var(--success)",
                    color: "#06231A",
                    borderColor: "var(--success)",
                    padding: "8px 14px",
                    fontSize: "12px",
                    fontWeight: 700,
                  }}
                >
                  <Check size={14} /> Confirmar Atendimento
                </button>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Registro do Dia (Histórico recente com rechamada) ── */}
      {registryTickets.length > 0 && (
        <div className="card animate-fade" style={{ overflow: "hidden" }}>
          <div
            style={{
              padding: "16px 20px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <h3 style={{ fontSize: "15px", display: "flex", alignItems: "center", gap: "8px" }}>
              <ClipboardList size={16} /> Registro do Dia
            </h3>
            <span className="tag">{registryTickets.length}</span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--border)" }}>
                  {["Nome", "Categoria", "Status", "Guichê", "Horário", "Ações"].map((h) => (
                    <th
                      key={h}
                      className="mono"
                      style={{
                        padding: "10px 14px",
                        textAlign: "left",
                        fontSize: "10px",
                        color: "var(--text-muted)",
                        textTransform: "uppercase",
                        letterSpacing: "0.08em",
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {registryTickets.map((t, i) => {
                  const badge = STATUS_BADGE[t.status] || {
                    label: t.status,
                    Icon: Check,
                    color: "var(--text-muted)",
                    bg: "transparent",
                  };
                  const timeShown = t.servedAt || t.removedAt || t.leftAt || t.joinedAt;
                  return (
                    <tr
                      key={t.token}
                      className="animate-slide"
                      style={{
                        borderBottom: "1px solid var(--border)",
                        animationDelay: `${i * 0.02}s`,
                      }}
                    >
                      <td style={{ padding: "12px 14px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          {(t.code || t.ticketNumber) && (
                            <span className="mono" style={{ fontSize: "12px", fontWeight: 700, color: "var(--text-muted)" }}>
                              #{t.code || t.ticketNumber}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => setDetailTicket(t)}
                            style={{
                              background: "transparent",
                              border: "none",
                              padding: 0,
                              margin: 0,
                              font: "inherit",
                              fontWeight: 600,
                              fontSize: "14px",
                              color: "var(--text)",
                              cursor: "pointer",
                              textDecoration: "underline",
                              textDecorationColor: "var(--border)",
                              textUnderlineOffset: "3px",
                            }}
                            title="Clique para ver dados do cliente"
                          >
                            {t.name}
                          </button>
                          {getTicketCustomFields(t).length > 0 && (
                            <button
                              type="button"
                              onClick={() => setDetailTicket(t)}
                              className="tag"
                              style={{ fontSize: "10px", cursor: "pointer", gap: "4px" }}
                            >
                              <FileText size={10} /> Dados
                            </button>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: "12px 14px" }}>
                        <span style={{ fontSize: "13px", color: "var(--text-muted)" }}>{t.category}</span>
                      </td>
                      <td style={{ padding: "12px 14px" }}>
                        <span
                          className="tag"
                          style={{
                            background: badge.bg,
                            color: badge.color,
                            borderColor: badge.bg,
                            fontSize: "11px",
                          }}
                        >
                          <badge.Icon size={11} /> {badge.label}
                        </span>
                      </td>
                      <td style={{ padding: "12px 14px" }}>
                        <span style={{ fontSize: "13px", color: "var(--text-muted)" }}>
                          {t.counter || "—"}
                        </span>
                      </td>
                      <td style={{ padding: "12px 14px" }}>
                        <span className="mono" style={{ fontSize: "12px", color: "var(--text-dim)" }}>
                          {new Date(timeShown).toLocaleTimeString("pt-BR")}
                        </span>
                      </td>
                      <td style={{ padding: "12px 14px" }}>
                        <button
                          className="btn"
                          onClick={() => setRecallTarget(t)}
                          style={{ padding: "6px 12px", fontSize: "12px" }}
                        >
                          <RotateCcw size={13} /> Chamar de Volta
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Modal: Seleção de Guichê (Alta 5) ── */}
      <Modal open={counterModalOpen} onClose={() => setCounterModalOpen(false)} maxWidth="480px">
        <h3 style={{ marginBottom: "8px", fontSize: "17px" }}>Escolha seu Guichê</h3>
        <p style={{ color: "var(--text-muted)", fontSize: "13px", marginBottom: "20px" }}>
          Selecione em qual guichê você irá atender.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "20px" }}>
          {counters.map((c) => {
            const claim = counterClaims[c.id];
            const isMine = myCounter?.id === c.id;
            const isTaken = claim && !isMine;

            return (
              <div
                key={c.id}
                className="card"
                style={{
                  padding: "14px 18px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  background: isMine
                    ? "var(--accent-glow)"
                    : isTaken
                    ? "var(--surface-hover)"
                    : "var(--surface)",
                  borderColor: isMine ? "var(--accent)" : "var(--border)",
                  opacity: isTaken ? 0.7 : 1,
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: "14px", color: "var(--text)" }}>{c.name}</div>
                  <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "2px" }}>
                    {isMine
                      ? "Seu guichê atual"
                      : isTaken
                      ? `Em uso por: ${claim.name}`
                      : "Livre para atendimento"}
                  </div>
                </div>

                {isMine ? (
                  <span className="tag" style={{ background: "var(--accent)", color: "#04141C" }}>
                    Ativo
                  </span>
                ) : isTaken ? (
                  <span className="tag" style={{ background: "transparent", color: "var(--text-muted)" }}>
                    Ocupado
                  </span>
                ) : (
                  <button
                    className="btn btn-primary"
                    onClick={() => claimCounterAction(c.id)}
                    style={{ padding: "6px 14px", fontSize: "12px" }}
                  >
                    Assumir Guichê
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <button
          className="btn"
          onClick={() => setCounterModalOpen(false)}
          style={{ width: "100%", padding: "10px", fontSize: "13px" }}
        >
          Fechar
        </button>
      </Modal>

      {/* ── Modal: Operadores na Sala (Prioridade 6) ── */}
      <Modal open={showOperatorsModal} onClose={() => setShowOperatorsModal(false)} maxWidth="480px">
        <h3 style={{ marginBottom: "6px", fontSize: "17px", display: "flex", alignItems: "center", gap: "8px" }}>
          <Users size={18} color="var(--primary)" /> Operadores na Sala
        </h3>
        <p style={{ color: "var(--text-muted)", fontSize: "13px", marginBottom: "18px" }}>
          Conectados agora ({Object.keys(counterClaims).length})
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "20px" }}>
          {counters.map((c) => {
            const claim = counterClaims[c.id];
            const isMine = myCounter?.id === c.id;

            return (
              <div
                key={c.id}
                className="card"
                style={{
                  padding: "12px 16px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  background: isMine
                    ? "var(--accent-glow)"
                    : claim
                    ? "var(--surface)"
                    : "var(--surface-hover)",
                  borderColor: isMine ? "var(--accent)" : "var(--border)",
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: "14px", color: "var(--text)" }}>
                    {c.name}
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "2px" }}>
                    {claim ? (
                      <span>
                        Operado por: <strong style={{ color: "var(--text)" }}>{claim.name}</strong> {isMine ? "(você)" : ""}
                      </span>
                    ) : (
                      <span style={{ color: "var(--text-dim)" }}>Guichê livre no momento</span>
                    )}
                  </div>
                </div>

                <span
                  className="tag"
                  style={{
                    background: claim ? (isMine ? "var(--accent)" : "var(--primary-glow)") : "transparent",
                    color: claim ? (isMine ? "#04141C" : "var(--primary)") : "var(--text-dim)",
                    borderColor: claim ? (isMine ? "var(--accent)" : "var(--primary)") : "var(--border)",
                  }}
                >
                  {claim ? (isMine ? "Seu Guichê" : "Em Atendimento") : "Disponível"}
                </span>
              </div>
            );
          })}
        </div>

        <button
          className="btn"
          onClick={() => setShowOperatorsModal(false)}
          style={{ width: "100%", padding: "10px", fontSize: "13px" }}
        >
          Fechar
        </button>
      </Modal>

      {/* ── Modal: Adicionar Manualmente (Média 5) ── */}
      <Modal open={manualModal} onClose={() => setManualModal(false)}>
        <h3 style={{ marginBottom: "18px" }}>Adicionar Manualmente</h3>
        <div style={{ marginBottom: "14px" }}>
          <label
            className="mono"
            style={{
              fontSize: "11px",
              color: "var(--text-muted)",
              display: "block",
              marginBottom: "6px",
              textTransform: "uppercase",
            }}
          >
            Nome do Cliente
          </label>
          <input
            className="input"
            placeholder="Nome completo"
            value={manualForm.name}
            onChange={(e) => setManualForm({ ...manualForm, name: e.target.value })}
            autoFocus
          />
        </div>
        <div style={{ marginBottom: "14px" }}>
          <label
            className="mono"
            style={{
              fontSize: "11px",
              color: "var(--text-muted)",
              display: "block",
              marginBottom: "6px",
              textTransform: "uppercase",
            }}
          >
            Categoria
          </label>
          <select
            className="input"
            value={manualForm.category}
            onChange={(e) => setManualForm({ ...manualForm, category: e.target.value })}
          >
            {categories.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {currentRoom?.customFields?.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginBottom: "20px" }}>
            {currentRoom.customFields.map((field) => (
              <CustomFieldInput
                key={field.id}
                field={field}
                value={manualCustom[field.id]}
                onChange={(v) => setManualCustom({ ...manualCustom, [field.id]: v })}
              />
            ))}
          </div>
        )}

        {manualError && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              padding: "10px 14px",
              borderRadius: "8px",
              background: "var(--danger-glow, rgba(239, 68, 68, 0.15))",
              border: "1px solid var(--danger)",
              color: "var(--danger)",
              fontSize: "13px",
              marginBottom: "16px",
            }}
          >
            <AlertTriangle size={15} style={{ flexShrink: 0 }} />
            <span>{manualError}</span>
          </div>
        )}

        <div style={{ display: "flex", gap: "10px" }}>
          <button
            className="btn"
            onClick={() => setManualModal(false)}
            style={{ flex: 1, padding: "12px" }}
          >
            Cancelar
          </button>
          <button
            className="btn btn-primary"
            onClick={addManual}
            style={{ flex: 2, padding: "12px", fontWeight: 700 }}
          >
            Adicionar à Fila
          </button>
        </div>
      </Modal>

      {/* ── Modal de Confirmação para Encerrar Dia (Alta 2) ── */}
      <Modal open={confirmCloseModalOpen} onClose={() => setConfirmCloseModalOpen(false)} maxWidth="480px">
        <h3 style={{ fontSize: "18px", marginBottom: "12px" }}>Encerrar Expediente</h3>

        {!canCloseDay ? (
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "12px",
                background: "var(--danger-glow)",
                border: "1px solid var(--danger-glow)",
                borderRadius: "8px",
                padding: "16px",
                marginBottom: "20px",
                color: "var(--danger)",
              }}
            >
              <AlertTriangle size={20} style={{ flexShrink: 0, marginTop: "2px" }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: "14px", marginBottom: "4px" }}>
                  A fila ainda não está vazia!
                </div>
                <div style={{ fontSize: "13px", lineHeight: "1.5" }}>
                  Ainda constam:
                  <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
                    {queue.length > 0 && <li>{queue.length} cliente(s) aguardando na fila.</li>}
                    {calledTickets.length > 0 && (
                      <li>{calledTickets.length} cliente(s) em atendimento no momento.</li>
                    )}
                  </ul>
                  Conclua os atendimentos ou remova todos antes de encerrar o expediente.
                </div>
              </div>
            </div>

            <button
              className="btn"
              onClick={() => setConfirmCloseModalOpen(false)}
              style={{ width: "100%", padding: "12px", fontSize: "14px", fontWeight: 600 }}
            >
              Entendido, voltar à fila
            </button>
          </div>
        ) : (
          <div>
            <p style={{ color: "var(--text-muted)", fontSize: "14px", marginBottom: "24px", lineHeight: "1.5" }}>
              Todos os clientes do dia foram atendidos ou removidos. Tem certeza de que deseja finalizar o
              dia de hoje? A sala será encerrada e um relatório detalhado será gerado.
            </p>

            <div style={{ display: "flex", gap: "10px" }}>
              <button
                className="btn"
                onClick={() => setConfirmCloseModalOpen(false)}
                style={{ flex: 1, padding: "12px" }}
                disabled={closingDay}
              >
                Cancelar
              </button>
              <button
                className="btn"
                onClick={handleExecuteCloseDay}
                disabled={closingDay}
                style={{
                  flex: 1,
                  padding: "12px",
                  background: "var(--danger)",
                  color: "#fff",
                  borderColor: "var(--danger)",
                  fontWeight: 700,
                }}
              >
                {closingDay ? "Encerrando..." : "Sim, Encerrar Dia"}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── Modal de Rechamada (Média 1 & Prioridade 5) ── */}
      <RecallModal
        open={!!recallTarget}
        onClose={() => setRecallTarget(null)}
        ticket={recallTarget}
        counters={counters}
        categories={currentRoom?.categories || []}
        myCounterName={myCounter?.name}
        onRecall={handleRecall}
      />

      {/* ── Modal: Detalhes do Cliente (Campos Personalizados) ── */}
      <Modal open={!!detailTicket} onClose={() => setDetailTicket(null)} maxWidth="460px">
        {detailTicket && (
          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span className="mono tag" style={{ fontWeight: 700 }}>
                  #{detailTicket.code || detailTicket.ticketNumber || "001"}
                </span>
                <h3 style={{ fontSize: "17px", margin: 0 }}>{detailTicket.name}</h3>
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => setDetailTicket(null)}
                style={{ padding: "6px", border: "none", background: "transparent" }}
                aria-label="Fechar"
              >
                <X size={16} />
              </button>
            </div>

            <div
              className="card"
              style={{
                padding: "12px 14px",
                marginBottom: "16px",
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "10px",
                fontSize: "12px",
              }}
            >
              <div>
                <div style={{ color: "var(--text-muted)", fontSize: "10px", textTransform: "uppercase" }}>Categoria</div>
                <div style={{ fontWeight: 600 }}>{detailTicket.category}</div>
              </div>
              <div>
                <div style={{ color: "var(--text-muted)", fontSize: "10px", textTransform: "uppercase" }}>Prioridade</div>
                <div style={{ fontWeight: 700, color: getPriorityColor(detailTicket.priority) }}>
                  {PRIORITY_OPTIONS.find((p) => p.value === detailTicket.priority)?.label || "Baixa"}
                </div>
              </div>
              <div>
                <div style={{ color: "var(--text-muted)", fontSize: "10px", textTransform: "uppercase" }}>Entrada</div>
                <div className="mono">
                  {detailTicket.joinedAt ? new Date(detailTicket.joinedAt).toLocaleTimeString("pt-BR") : "—"}
                </div>
              </div>
              <div>
                <div style={{ color: "var(--text-muted)", fontSize: "10px", textTransform: "uppercase" }}>Guichê</div>
                <div>{detailTicket.counter || "Aguardando"}</div>
              </div>
            </div>

            <div style={{ marginBottom: "18px" }}>
              <div
                className="mono"
                style={{
                  fontSize: "11px",
                  color: "var(--text-muted)",
                  textTransform: "uppercase",
                  marginBottom: "8px",
                }}
              >
                Dados do Check-in
              </div>
              {getTicketCustomFields(detailTicket).length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {getTicketCustomFields(detailTicket).map((f) => (
                    <div
                      key={f.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "12px",
                        padding: "10px 12px",
                        borderRadius: "8px",
                        background: "var(--surface-hover)",
                        border: "1px solid var(--border)",
                        fontSize: "13px",
                      }}
                    >
                      <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>{f.label}</span>
                      <span style={{ color: "var(--text)", fontWeight: 700, textAlign: "right" }}>{f.value}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p style={{ fontSize: "13px", color: "var(--text-muted)", margin: 0 }}>
                  Nenhum campo personalizado preenchido para este cliente.
                </p>
              )}
            </div>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setDetailTicket(null)}
              style={{ width: "100%", padding: "10px", fontSize: "13px" }}
            >
              Fechar
            </button>
          </div>
        )}
      </Modal>

      {/* ── Modal de Logs de Auditoria (Média 4) ── */}
      <LogsModal open={logsModalOpen} onClose={() => setLogsModalOpen(false)} logs={logs} />

      {/* ── Modal de Histórico de Sessões (Média 6) ── */}
      <HistoryModal
        open={historyModalOpen}
        onClose={() => setHistoryModalOpen(false)}
        history={historyData}
      />

      {/* ── Modal: Relatório Final pós Encerramento (Alta 2 & Média 4/6) ── */}
      <Modal open={closeDayModal} onClose={() => {}} maxWidth="500px">
        {report && (
          <>
            <div style={{ textAlign: "center", marginBottom: "24px" }}>
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: "14px",
                  background: "var(--accent-light)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  margin: "0 auto 14px",
                }}
              >
                <ClipboardList size={26} color="var(--accent)" />
              </div>
              <h2>Relatório da Sessão</h2>
              <p className="mono" style={{ color: "var(--text-muted)", fontSize: "12px" }}>
                {report.roomName} · {new Date(report.date).toLocaleDateString("pt-BR")}
              </p>
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "10px",
                marginBottom: "20px",
              }}
            >
              {[
                { label: "Atendidos", value: report.totalServed, color: "var(--success)" },
                { label: "Removidos", value: report.totalRemovedByHost, color: "var(--danger)" },
                { label: "Saíram", value: report.totalLeftVoluntarily, color: "var(--warn)" },
                { label: "Espera Média", value: `${report.avgWaitMinutes}min`, color: "var(--info)" },
              ].map((s) => (
                <div
                  key={s.label}
                  style={{
                    background: "var(--surface-hover)",
                    borderRadius: "10px",
                    padding: "14px",
                    textAlign: "center",
                  }}
                >
                  <div
                    className="mono"
                    style={{ fontSize: "10px", color: "var(--text-muted)", marginBottom: "4px" }}
                  >
                    {s.label}
                  </div>
                  <div className="mono" style={{ fontSize: "22px", fontWeight: 800, color: s.color }}>
                    {s.value}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "16px" }}>
              <button
                className="btn"
                onClick={() => exportToCSV(report)}
                style={{ padding: "12px", fontWeight: 700, fontSize: "13px" }}
              >
                <Download size={14} /> Baixar CSV
              </button>
              <button
                className="btn"
                onClick={() => exportToExcel(report)}
                style={{ padding: "12px", fontWeight: 700, fontSize: "13px" }}
              >
                <Download size={14} /> Baixar Excel (.xls)
              </button>
              <button
                className="btn"
                onClick={() => exportToPDF(report)}
                style={{ padding: "12px", fontWeight: 700, fontSize: "13px" }}
              >
                <Download size={14} /> Imprimir / PDF
              </button>
              <button
                className="btn"
                onClick={() => exportToJSON(report)}
                style={{ padding: "12px", fontWeight: 700, fontSize: "13px" }}
              >
                <Download size={14} /> Baixar JSON
              </button>
            </div>
            <button
              className="btn btn-primary"
              onClick={() => {
                setCloseDayModal(false);
                onCloseDay();
              }}
              style={{ width: "100%", padding: "12px" }}
            >
              Concluir e Voltar ao Início
            </button>
          </>
        )}
      </Modal>
    </div>
  );
};

export default QueueManagementScreen;
