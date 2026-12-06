/**
 * screens/LandingScreen.jsx
 *
 * Tela inicial — Kiwii
 * - Mostra instituição ativa, cargo real (RBAC) e salas ativas (guichês).
 * - Acompanhamento em tempo real de senha ativa com alerta de chamado de volta.
 * - Navegação para criação de sala, membros, dashboard e troca de instituição.
 * - Onboarding fluido para contas sem instituição (convites pendentes por e-mail).
 */
import { useState, useEffect } from "react";
import {
  Users,
  LayoutDashboard,
  Ticket,
  Settings,
  Plus,
  AlertCircle,
  ChevronDown,
  ChevronRight,
  X,
  Mail,
  Building2,
  CheckCircle,
  Lock,
  DoorOpen,
  BarChart3,
  LogOut,
  RotateCcw,
  Bell,
  Trash2,
  User,
} from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useTheme } from "../hooks/useTheme";
import {
  createOrg,
  updateOrg,
  deleteOrg,
  fetchActiveRooms,
  fetchMyInvites,
  acceptInvite,
  fetchSavedRooms,
  openDayRoom,
  fetchJoinRequests,
} from "../lib/api";
import socket from "../lib/socket";
import ConfirmModal from "../components/ConfirmModal";
import Modal from "../components/Modal";
import ProfileModal from "../components/ProfileModal";

const ROLE_LABELS = { owner: "Administrador", admin: "Administrador", operator: "Operador" };

const LandingScreen = ({ onNavigate }) => {
  const { user, activeOrg, orgs, switchOrg, signOut, refreshOrgs } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [hovered, setHovered] = useState(null);
  const [showOrgMenu, setShowOrgMenu] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [editOrgName, setEditOrgName] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orgError, setOrgError] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState(false);

  // Salas ativas da instituição (para entrar como guichê) - Priority 5
  const [activeRooms, setActiveRooms] = useState([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [roomWarning, setRoomWarning] = useState(null); // { title, message, roomCode }

  // Salas permanentes salvas (Modelos/Presets) e Solicitações de Entrada
  const [savedRooms, setSavedRooms] = useState([]);
  const [joinRequests, setJoinRequests] = useState([]);
  const [openingSavedRoomId, setOpeningSavedRoomId] = useState(null);

  // Convites pendentes por e-mail - Priority 7
  const [pendingInvites, setPendingInvites] = useState([]);
  const [acceptingToken, setAcceptingToken] = useState(null);

  // Perfil do usuário e menu
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  useEffect(() => {
    if (!userMenuOpen) return;
    const handleClickOutside = (e) => {
      if (!e.target.closest("#user-profile-menu-container")) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [userMenuOpen]);

  useEffect(() => {
    if (!showOrgMenu) return;
    const handleClickOutside = (e) => {
      if (!e.target.closest("#org-selector-menu-container")) {
        setShowOrgMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showOrgMenu]);

  // ── Ticket ativo do cliente (acompanhamento e recall no menu principal) (M1/M8) ──
  const [activeTicketData, setActiveTicketData] = useState(() => {
    try {
      const saved =
        localStorage.getItem("kiwii_active_ticket") ||
        localStorage.getItem("fila_io_active_ticket");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (!activeTicketData?.ticket?.token || !activeTicketData?.room?.code) return;

    const { ticket, room } = activeTicketData;

    const joinRoom = () => {
      socket.emit("client:join", {
        roomCode: room.code,
        token: ticket.token,
      });
    };

    if (socket.connected) joinRoom();
    socket.on("connect", joinRoom);

    const handleQueueUpdate = ({ roomCode, queue }) => {
      if (roomCode?.toUpperCase() !== room.code?.toUpperCase()) return;
      const me = queue.find(
        (t) =>
          (ticket.id && t.id === ticket.id) ||
          (t.token && t.token === ticket.token)
      );
      if (!me) return;
      setActiveTicketData((prev) => {
        if (!prev) return null;
        const updated = {
          ...prev,
          ticket: { ...prev.ticket, ...me, status: "waiting", isRecall: false },
        };
        try {
          localStorage.setItem("kiwii_active_ticket", JSON.stringify(updated));
        } catch {}
        return updated;
      });
    };

    const handleTicketCalled = (data) => {
      const t = data.token || data.ticket?.token;
      if (t !== ticket.token) return;
      navigator.vibrate?.([200, 100, 200, 100, 400]);
      setActiveTicketData((prev) => {
        if (!prev) return null;
        const updated = {
          ...prev,
          ticket: {
            ...prev.ticket,
            status: "called",
            isRecall: false,
            counter: data.counter || prev.ticket.counter,
          },
        };
        try {
          localStorage.setItem("kiwii_active_ticket", JSON.stringify(updated));
        } catch {}
        return updated;
      });
    };

    const handleTicketRecalled = (data) => {
      const t = data.token || data.ticket?.token;
      if (t !== ticket.token) return;
      navigator.vibrate?.([300, 150, 300, 150, 600]);
      setActiveTicketData((prev) => {
        if (!prev) return null;
        const updated = {
          ...prev,
          ticket: {
            ...prev.ticket,
            status: "called",
            isRecall: true,
            category: data.category || prev.ticket.category,
            counter: data.counterName || data.counter || prev.ticket.counter,
          },
        };
        try {
          localStorage.setItem("kiwii_active_ticket", JSON.stringify(updated));
        } catch {}
        return updated;
      });
    };

    const handleTicketServed = ({ token }) => {
      if (token !== ticket.token) return;
      setActiveTicketData((prev) => {
        if (!prev) return null;
        const updated = {
          ...prev,
          ticket: { ...prev.ticket, status: "served", isRecall: false },
        };
        try {
          localStorage.setItem("kiwii_active_ticket", JSON.stringify(updated));
        } catch {}
        return updated;
      });
    };

    socket.on("queue_update", handleQueueUpdate);
    socket.on("ticket_called", handleTicketCalled);
    socket.on("ticket_recalled", handleTicketRecalled);
    socket.on("ticket_served", handleTicketServed);

    return () => {
      socket.off("connect", joinRoom);
      socket.off("queue_update", handleQueueUpdate);
      socket.off("ticket_called", handleTicketCalled);
      socket.off("ticket_recalled", handleTicketRecalled);
      socket.off("ticket_served", handleTicketServed);
    };
  }, [activeTicketData?.ticket?.token, activeTicketData?.room?.code]);

  // Carrega salas ativas, salas salvas e solicitações de entrada da instituição
  useEffect(() => {
    if (!activeOrg?.id) {
      setActiveRooms([]);
      setSavedRooms([]);
      setJoinRequests([]);
      return;
    }
    setLoadingRooms(true);
    fetchActiveRooms(activeOrg.id)
      .then((data) => setActiveRooms(data.rooms || []))
      .catch(() => setActiveRooms([]))
      .finally(() => setLoadingRooms(false));

    fetchSavedRooms(activeOrg.id)
      .then((data) => setSavedRooms(data.savedRooms || data.rooms || []))
      .catch(() => setSavedRooms([]));

    if (["admin", "owner"].includes(activeOrg.role)) {
      fetchJoinRequests(activeOrg.id)
        .then((data) => setJoinRequests(data.requests || []))
        .catch(() => setJoinRequests([]));
    }
  }, [activeOrg?.id, activeOrg?.role]);

  const handleOpenSavedRoom = async (savedRoom) => {
    setOpeningSavedRoomId(savedRoom.id);
    try {
      const data = await openDayRoom(activeOrg.id, { savedRoomId: savedRoom.id });
      onNavigate("host-panel", { roomCode: data.code || data.room?.code, room: data.room });
    } catch (err) {
      alert(`Erro ao abrir sala: ${err.message}`);
    } finally {
      setOpeningSavedRoomId(null);
    }
  };

  // Carrega convites pendentes do usuário logado
  useEffect(() => {
    if (!user) return;
    fetchMyInvites()
      .then((data) => setPendingInvites(data.invites || []))
      .catch(() => setPendingInvites([]));
  }, [user]);

  const handleCreateOrg = async () => {
    if (!newOrgName.trim()) return;
    setIsSubmitting(true);
    setOrgError("");
    try {
      const res = await createOrg(newOrgName.trim());
      const createdOrg = res.org || res;
      await refreshOrgs();
      switchOrg({ ...createdOrg, role: createdOrg.role || "admin" });
      setNewOrgName("");
      setShowCreateModal(false);
    } catch (err) {
      setOrgError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateOrg = async () => {
    if (!editOrgName.trim() || !activeOrg) return;
    setIsSubmitting(true);
    setOrgError("");
    try {
      const res = await updateOrg(activeOrg.id, { name: editOrgName.trim() });
      const updatedOrg = res.org || res;
      await refreshOrgs();
      switchOrg({ ...updatedOrg, role: updatedOrg.role || activeOrg.role });
      setShowSettingsModal(false);
    } catch (err) {
      setOrgError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteOrg = async () => {
    if (!activeOrg) return;
    setIsSubmitting(true);
    try {
      await deleteOrg(activeOrg.id);
      await refreshOrgs();
      setDeleteConfirm(false);
      setShowSettingsModal(false);
    } catch (err) {
      setOrgError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAcceptPendingInvite = async (token) => {
    setAcceptingToken(token);
    try {
      await acceptInvite(token);
      await refreshOrgs();
      setPendingInvites((prev) => prev.filter((i) => i.token !== token));
    } catch (err) {
      alert(`Erro ao aceitar convite: ${err.message}`);
    } finally {
      setAcceptingToken(null);
    }
  };

  const dismissActiveTicket = () => {
    try {
      localStorage.removeItem("kiwii_active_ticket");
      localStorage.removeItem("fila_io_active_ticket");
    } catch {}
    setActiveTicketData(null);
  };

  return (
    <div
      style={{
        minHeight: "100dvh",
        background: "var(--bg)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "16px 16px 84px",
        position: "relative",
      }}
    >
      {/* ── Topbar em fluxo normal (evita colisão com logo e menus no mobile) ── */}
      <div
        className="kiwii-topbar"
        style={{
          maxWidth: "960px",
          margin: "0 auto 20px",
          order: -1,
        }}
      >
        {/* Seletor de Instituição */}
        {user && activeOrg ? (
          <div
            id="org-selector-menu-container"
            style={{ position: "relative", flex: "1 1 0", minWidth: 0, display: "flex", justifyContent: "flex-start" }}
          >
            <button
              onClick={() => {
                setShowOrgMenu((prev) => {
                  const next = !prev;
                  if (next) setUserMenuOpen(false);
                  return next;
                });
              }}
              className="btn btn-secondary"
              style={{
                padding: "8px 10px",
                gap: "6px",
                fontSize: "13px",
                fontWeight: 600,
                maxWidth: "100%",
                minWidth: 0,
              }}
            >
              <Building2 size={16} color="var(--primary)" style={{ flexShrink: 0 }} />
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  minWidth: 0,
                }}
              >
                {activeOrg.name}
              </span>
              <span
                className="tag kiwii-hide-xs"
                style={{
                  fontSize: "11px",
                  background: "var(--primary-muted)",
                  color: "var(--primary)",
                  flexShrink: 0,
                }}
              >
                {ROLE_LABELS[activeOrg.role] || activeOrg.role}
              </span>
              <ChevronDown size={14} style={{ flexShrink: 0 }} />
            </button>

            {showOrgMenu && (
              <div
                className="card animate-fade"
                style={{
                  position: "absolute",
                  top: "calc(100% + 8px)",
                  left: 0,
                  width: "min(270px, calc(100vw - 32px))",
                  padding: "8px",
                  zIndex: 200,
                  boxShadow: "var(--shadow-lg)",
                }}
              >
                <div style={{ fontSize: "11px", fontWeight: 700, color: "var(--text-dim)", padding: "6px 8px", textTransform: "uppercase" }}>
                  Suas Instituições
                </div>
                {orgs.map((o) => (
                  <button
                    key={o.id}
                    onClick={() => {
                      switchOrg(o);
                      setShowOrgMenu(false);
                    }}
                    className="btn"
                    style={{
                      width: "100%",
                      justifyContent: "space-between",
                      padding: "8px 10px",
                      background: o.id === activeOrg.id ? "var(--surface-alt)" : "transparent",
                      border: "none",
                      fontSize: "13px",
                      textAlign: "left",
                      gap: "8px",
                    }}
                  >
                    <span style={{ fontWeight: o.id === activeOrg.id ? 700 : 400, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {o.name}
                    </span>
                    <span className="tag" style={{ fontSize: "10px", flexShrink: 0 }}>{ROLE_LABELS[o.role] || o.role}</span>
                  </button>
                ))}
                <div style={{ borderTop: "1px solid var(--border)", marginTop: "6px", paddingTop: "6px" }}>
                  <button
                    onClick={() => {
                      setShowOrgMenu(false);
                      setShowCreateModal(true);
                    }}
                    className="btn"
                    style={{ width: "100%", justifyContent: "flex-start", padding: "8px 10px", border: "none", fontSize: "13px", gap: "8px", color: "var(--primary)" }}
                  >
                    <Plus size={14} style={{ flexShrink: 0 }} /> Nova Instituição
                  </button>
                  {["owner", "admin"].includes(activeOrg.role) && (
                    <button
                      onClick={() => {
                        setShowOrgMenu(false);
                        setEditOrgName(activeOrg.name);
                        setShowSettingsModal(true);
                      }}
                      className="btn"
                      style={{ width: "100%", justifyContent: "flex-start", padding: "8px 10px", border: "none", fontSize: "13px", gap: "8px" }}
                    >
                      <Settings size={14} style={{ flexShrink: 0 }} /> Configurações
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div />
        )}

        {/* Perfil & Menu do Usuário */}
        {user ? (
          <div id="user-profile-menu-container" style={{ position: "relative", flexShrink: 0, marginLeft: "auto" }}>
            <button
              onClick={() => {
                setUserMenuOpen((prev) => {
                  const next = !prev;
                  if (next) setShowOrgMenu(false);
                  return next;
                });
              }}
              className="btn btn-secondary"
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                padding: "6px 10px 6px 6px",
                borderRadius: "30px",
                border: "1px solid var(--border)",
                background: userMenuOpen ? "var(--surface-hover)" : "var(--surface)",
                cursor: "pointer",
                transition: "all 0.15s ease",
                maxWidth: "100%",
              }}
              title="Menu de perfil e configurações"
            >
              <div
                style={{
                  width: "28px",
                  height: "28px",
                  borderRadius: "50%",
                  background: "linear-gradient(135deg, var(--accent) 0%, var(--primary) 100%)",
                  color: "#03171F",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "12px",
                  fontWeight: 800,
                  flexShrink: 0,
                }}
              >
                {(user.profile?.name || user.email || "U").trim()[0].toUpperCase()}
              </div>
              <span
                style={{
                  fontSize: "13px",
                  fontWeight: 600,
                  color: "var(--text)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  maxWidth: "clamp(72px, 24vw, 150px)",
                }}
              >
                {user.profile?.name ?? user.email.split("@")[0]}
              </span>
              <ChevronDown
                size={14}
                style={{
                  color: "var(--text-muted)",
                  transform: userMenuOpen ? "rotate(180deg)" : "rotate(0deg)",
                  transition: "transform 0.2s ease",
                  flexShrink: 0,
                }}
              />
            </button>

            {userMenuOpen && (
              <div
                className="card animate-fade"
                style={{
                  position: "absolute",
                  right: 0,
                  top: "calc(100% + 8px)",
                  width: "min(250px, calc(100vw - 32px))",
                  padding: "8px",
                  zIndex: 200,
                  boxShadow: "var(--shadow-lg)",
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  borderRadius: "12px",
                }}
              >
                {/* Cabeçalho do menu */}
                <div style={{ padding: "8px 10px 10px", borderBottom: "1px solid var(--border)", marginBottom: "6px", textAlign: "left" }}>
                  <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {user.profile?.name ?? "Usuário"}
                  </div>
                  <div style={{ fontSize: "11px", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {user.email}
                  </div>
                  {activeOrg && (
                    <div style={{ marginTop: "6px" }}>
                      <span className="tag" style={{ fontSize: "10px", padding: "2px 6px" }}>
                        {activeOrg.name} · {ROLE_LABELS[activeOrg.role] || activeOrg.role}
                      </span>
                    </div>
                  )}
                </div>

                {/* Opções */}
                <button
                  onClick={() => {
                    setUserMenuOpen(false);
                    setProfileModalOpen(true);
                  }}
                  className="btn"
                  style={{
                    width: "100%",
                    justifyContent: "flex-start",
                    padding: "8px 10px",
                    border: "none",
                    fontSize: "13px",
                    gap: "8px",
                    background: "transparent",
                    color: "var(--text)",
                    borderRadius: "6px",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-hover)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  <User size={15} color="var(--accent)" />
                  <span>Meu Perfil & Conta</span>
                </button>

                <button
                  onClick={() => {
                    setUserMenuOpen(false);
                    onNavigate("org-setup");
                  }}
                  className="btn"
                  style={{
                    width: "100%",
                    justifyContent: "flex-start",
                    padding: "8px 10px",
                    border: "none",
                    fontSize: "13px",
                    gap: "8px",
                    background: "transparent",
                    color: "var(--text)",
                    borderRadius: "6px",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-hover)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  <Building2 size={15} color="var(--primary)" />
                  <span>Minhas Instituições</span>
                </button>

                <div style={{ height: "1px", background: "var(--border)", margin: "6px 0" }} />

                <button
                  onClick={() => {
                    setUserMenuOpen(false);
                    signOut();
                  }}
                  className="btn"
                  style={{
                    width: "100%",
                    justifyContent: "flex-start",
                    padding: "8px 10px",
                    border: "none",
                    fontSize: "13px",
                    gap: "8px",
                    background: "transparent",
                    color: "var(--danger)",
                    borderRadius: "6px",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--danger-glow, rgba(239, 68, 68, 0.1))")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  <LogOut size={15} />
                  <span>Sair da Conta</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            onClick={() => onNavigate("auth")}
            className="btn btn-primary"
            style={{ padding: "8px 16px", fontSize: "13px", marginLeft: "auto" }}
          >
            Entrar / Cadastrar
          </button>
        )}
      </div>

      {/* ── Banner de Senha Ativa em fluxo (sem cobrir a topbar no mobile) ── */}
      {activeTicketData?.ticket && (
        <div
          className="animate-slide"
          style={{
            maxWidth: "560px",
            width: "100%",
            margin: "0 auto 16px",
            background:
              activeTicketData.ticket.status === "called"
                ? "var(--primary-glow, rgba(45,212,168,0.15))"
                : "var(--surface)",
            border: `1.5px solid ${
              activeTicketData.ticket.status === "called"
                ? "var(--primary)"
                : "var(--border)"
            }`,
            borderRadius: "12px",
            padding: "12px 16px",
            boxShadow: "var(--shadow-md)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "10px",
            position: "relative",
            zIndex: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "12px", flex: 1, minWidth: "180px" }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: "50%",
                background:
                  activeTicketData.ticket.status === "called"
                    ? "var(--primary)"
                    : "var(--primary-muted)",
                color: activeTicketData.ticket.status === "called" ? "#fff" : "var(--primary)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              {activeTicketData.ticket.isRecall ? (
                <RotateCcw size={18} />
              ) : activeTicketData.ticket.status === "called" ? (
                <Bell size={18} />
              ) : (
                <Ticket size={18} />
              )}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontWeight: 700,
                  fontSize: "13px",
                  color:
                    activeTicketData.ticket.status === "called"
                      ? "var(--primary)"
                      : "var(--text)",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  flexWrap: "wrap",
                }}
              >
                <span>Senha #{activeTicketData.ticket.code || activeTicketData.ticket.ticketNumber || "001"}</span>
                {activeTicketData.ticket.isRecall && (
                  <span
                    className="tag"
                    style={{
                      background: "var(--primary)",
                      color: "#fff",
                      fontSize: "10px",
                      padding: "2px 6px",
                      borderRadius: "4px",
                    }}
                  >
                    Chamado de Volta
                  </span>
                )}
              </div>
              <div
                style={{
                  fontSize: "12px",
                  color: "var(--text-secondary)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {activeTicketData.ticket.status === "called"
                  ? "Dirija-se ao atendimento agora!"
                  : activeTicketData.ticket.status === "served"
                  ? "Atendimento finalizado"
                  : `Aguardando · Posição: ${activeTicketData.ticket.position ?? "-"}`}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <button
              onClick={() => onNavigate("live-ticket", activeTicketData)}
              className="btn btn-primary btn-sm"
              style={{ fontSize: "12px" }}
            >
              Acompanhar
            </button>
            <button
              onClick={dismissActiveTicket}
              className="btn"
              style={{
                background: "transparent",
                border: "none",
                padding: "8px",
                color: "var(--text-dim)",
                cursor: "pointer",
              }}
              title="Dispensar aviso"
              aria-label="Dispensar aviso"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* ── Conteúdo Principal ── */}
      <div
        className="animate-fade"
        style={{
          width: "100%",
          maxWidth: "560px",
          textAlign: "center",
          margin: "auto 0",
          position: "relative",
          zIndex: 1,
        }}
      >
        <h1
          style={{
            fontSize: "36px",
            fontWeight: 800,
            letterSpacing: "-0.03em",
            marginBottom: "8px",
            color: "var(--text)",
          }}
        >
          Kiwi<span style={{ color: "var(--primary)" }}>i</span>
        </h1>
        <p style={{ color: "var(--text-secondary)", fontSize: "15px", marginBottom: "32px" }}>
          Controle de filas em tempo real para seu estabelecimento
        </p>

        {/* ── Convites Pendentes Detectados por E-mail (Priority 7) ── */}
        {user && pendingInvites.length > 0 && (
          <div
            className="card"
            style={{
              padding: "16px 20px",
              marginBottom: "24px",
              border: "1.5px solid var(--primary-border)",
              background: "var(--primary-glow)",
              textAlign: "left",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px", color: "var(--primary)", fontWeight: 700, fontSize: "14px" }}>
              <Mail size={16} /> Convites Pendentes Para Você
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {pendingInvites.map((inv) => (
                <div
                  key={inv.token}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 12px",
                    background: "var(--surface)",
                    borderRadius: "8px",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: "13px", color: "var(--text)" }}>{inv.org_name}</div>
                    <div style={{ fontSize: "11px", color: "var(--text-secondary)" }}>Cargo: {ROLE_LABELS[inv.role] || inv.role}</div>
                  </div>
                  <button
                    onClick={() => handleAcceptPendingInvite(inv.token)}
                    disabled={acceptingToken === inv.token}
                    className="btn btn-primary btn-sm"
                  >
                    {acceptingToken === inv.token ? "Aceitando..." : "Aceitar Convite"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Caso usuário não tenha organizações criadas (Priority 7) ── */}
        {user && orgs.length === 0 ? (
          <div className="card" style={{ padding: "28px", textAlign: "center", marginBottom: "24px" }}>
            <h3 style={{ fontSize: "18px", fontWeight: 700, marginBottom: "8px", color: "var(--text)" }}>
              Bem-vindo ao Kiwii!
            </h3>
            <p style={{ color: "var(--text-secondary)", fontSize: "13px", marginBottom: "20px" }}>
              Para começar a atender, crie sua instituição ou entre em uma já existente com código de convite.
            </p>
            <div style={{ display: "flex", gap: "10px", justifyContent: "center" }}>
              <button
                className="btn btn-primary"
                onClick={() => onNavigate("org-setup")}
                style={{ padding: "12px 20px" }}
              >
                Configurar Instituição
              </button>
            </div>
          </div>
        ) : (
          /* ── Cards de Ação Principal ── */
          <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginBottom: "28px" }}>
            {/* Paciente / Check-in */}
            <button
              onClick={() => onNavigate("client-checkin")}
              className="card btn"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "20px 24px",
                textAlign: "left",
                cursor: "pointer",
                border: "1.5px solid var(--border)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: "12px",
                    background: "var(--primary-muted)",
                    color: "var(--primary)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Ticket size={22} />
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: "16px", color: "var(--text)" }}>
                    Entrar em uma Fila
                  </div>
                  <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                    Pegue sua senha digital via QR Code ou código da sala
                  </div>
                </div>
              </div>
              <ChevronRight size={18} color="var(--text-dim)" />
            </button>

            {/* Criar Sala / Login para Visitantes sem conta */}
            {!user && (
              <button
                onClick={() => onNavigate("auth")}
                className="card btn"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "20px 24px",
                  textAlign: "left",
                  cursor: "pointer",
                  border: "1.5px solid var(--accent)",
                  background: "var(--accent-light)",
                  transition: "all 0.15s ease",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: "12px",
                      background: "var(--accent-glow)",
                      color: "var(--accent)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <DoorOpen size={22} />
                  </div>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 700, fontSize: "16px", color: "var(--text)" }}>
                        Para criar uma sala, faça Login
                      </span>
                      <span
                        className="tag"
                        style={{
                          background: "var(--accent)",
                          color: "#03171F",
                          fontSize: "11px",
                          fontWeight: 700,
                          padding: "2px 8px",
                          borderRadius: "6px",
                        }}
                      >
                        Acessar
                      </span>
                    </div>
                    <div style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "2px" }}>
                      Entre ou crie uma conta grátis para abrir salas e gerenciar atendimentos
                    </div>
                  </div>
                </div>
                <ChevronRight size={18} color="var(--accent)" />
              </button>
            )}

            {/* Abrir Sala / Host */}
            {user && activeOrg && (
              <button
                onClick={() => onNavigate("host-setup")}
                className="card btn"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "20px 24px",
                  textAlign: "left",
                  cursor: "pointer",
                  border: "1.5px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: "12px",
                      background: "var(--primary-muted)",
                      color: "var(--primary)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Plus size={22} />
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: "16px", color: "var(--text)" }}>
                      Abrir Nova Sala
                    </div>
                    <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                      Inicie uma sessão de atendimento para {activeOrg.name}
                    </div>
                  </div>
                </div>
                <ChevronRight size={18} color="var(--text-dim)" />
              </button>
            )}

            {/* Gerenciar Membros (Com indicador de solicitações pendentes) */}
            {user && activeOrg && ["owner", "admin"].includes(activeOrg.role) && (
              <button
                onClick={() => onNavigate("members")}
                className="card btn"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "16px 24px",
                  textAlign: "left",
                  cursor: "pointer",
                  border: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                  <Users size={20} color="var(--primary)" />
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <span style={{ fontWeight: 600, fontSize: "14px", color: "var(--text)" }}>
                        Membros da Equipe
                      </span>
                      {joinRequests.length > 0 && (
                        <span
                          className="tag"
                          style={{
                            background: "var(--primary)",
                            color: "#fff",
                            fontSize: "11px",
                            fontWeight: 700,
                            padding: "2px 8px",
                            borderRadius: "12px",
                          }}
                        >
                          {joinRequests.length} pendente{joinRequests.length > 1 ? "s" : ""}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                      Convites com link temporário e aprovação de equipe
                    </div>
                  </div>
                </div>
                <ChevronRight size={16} color="var(--text-dim)" />
              </button>
            )}

            {/* Dashboard & Histórico (M4/M6) */}
            {user && activeOrg && (
              <button
                onClick={() => onNavigate("host-dashboard")}
                className="card btn"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "16px 24px",
                  textAlign: "left",
                  cursor: "pointer",
                  border: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                  <BarChart3 size={20} color="var(--primary)" />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: "14px", color: "var(--text)" }}>
                      Dashboard & Histórico de Sessões
                    </div>
                    <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                      Acompanhe métricas, atendimentos passados e exporte relatórios
                    </div>
                  </div>
                </div>
                <ChevronRight size={16} color="var(--text-dim)" />
              </button>
            )}
          </div>
        )}

        {/* ── Salas Permanentes Cadastradas (Iniciar Dia - Prioridade 7) ── */}
        {user && activeOrg && savedRooms.length > 0 && (
          <div className="card" style={{ padding: "20px", textAlign: "left", marginBottom: "20px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
              <div>
                <h3 style={{ fontSize: "15px", fontWeight: 700, margin: 0, color: "var(--text)" }}>
                  Salas Cadastradas (Iniciar Dia)
                </h3>
                <p style={{ margin: "2px 0 0", fontSize: "12px", color: "var(--text-secondary)" }}>
                  Abra a fila do dia com 1 clique sem precisar reconfigurar
                </p>
              </div>
              {["admin", "owner"].includes(activeOrg.role) && (
                <button
                  onClick={() => onNavigate("host-setup")}
                  className="btn btn-secondary btn-sm"
                  style={{ gap: "4px", fontSize: "12px" }}
                >
                  <Plus size={14} /> Nova Sala
                </button>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {savedRooms.map((sr) => (
                <div
                  key={sr.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "12px",
                    padding: "12px 14px",
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: "8px",
                  }}
                >
                  <div style={{ minWidth: "160px", flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: "14px", color: "var(--text)" }}>
                      {sr.name}
                    </div>
                    <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
                      {sr.desk_count || 1} guichê(s) · {sr.categories?.length || 0} categoria(s)
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                    {["admin", "owner"].includes(activeOrg.role) && (
                      <button
                        onClick={() => onNavigate("host-setup", { editSavedRoom: sr })}
                        className="btn btn-secondary btn-sm"
                        style={{ fontSize: "12px", gap: "4px" }}
                        title="Configurar categorias, guichês e campos desta sala"
                      >
                        <Settings size={13} /> Configurar
                      </button>
                    )}
                    <button
                      onClick={() => handleOpenSavedRoom(sr)}
                      disabled={openingSavedRoomId === sr.id}
                      className="btn btn-primary btn-sm"
                      style={{ fontWeight: 700 }}
                    >
                      {openingSavedRoomId === sr.id ? "Abrindo..." : "Iniciar Dia"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Salas Ativas da Instituição (Guichês - Priority 5) ── */}
        {user && activeOrg && activeRooms.length > 0 && (
          <div className="card" style={{ padding: "20px", textAlign: "left", marginBottom: "20px" }}>
            <h3 style={{ fontSize: "15px", fontWeight: 700, marginBottom: "12px", color: "var(--text)" }}>
              Sessões em Andamento (Trabalhar como Guichê)
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {activeRooms.map((r) => (
                <div
                  key={r.code}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "12px",
                    padding: "12px 14px",
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: "8px",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: "14px", color: "var(--text)" }}>
                      {r.name} · <span className="mono" style={{ color: "var(--primary)" }}>{r.code}</span>
                    </div>
                    <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
                      {r.queueLength} cliente(s) na fila · {r.totalCounters || r.counters?.length || 1} guichê(s)
                      {r.occupiedCountersCount > 0 && (
                        <span style={{ color: r.isFull ? "var(--warn)" : "var(--primary)", marginLeft: "6px" }}>
                          · {r.occupiedCountersCount}/{r.totalCounters || r.counters?.length || 1} ocupado(s)
                          {r.occupiedBy?.length > 0 ? ` (${r.occupiedBy.join(", ")})` : ""}
                        </span>
                      )}
                      {r.locked && <span style={{ color: "var(--danger)", marginLeft: "8px" }}>🔒 Trancada</span>}
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      if (r.isFull) {
                        const isSingle = (r.totalCounters || r.counters?.length || 1) === 1;
                        setRoomWarning({
                          title: isSingle ? "Guichê Já Ocupado" : "Capacidade Máxima Atingida",
                          message: isSingle
                            ? `O guichê desta sala já está sendo operado por ${r.occupiedBy?.[0] || "outro operador"}. Esta sala possui apenas 1 guichê para atendimento.`
                            : `Todos os ${r.totalCounters} guichês desta sala já estão ocupados no momento (${r.occupiedBy?.join(", ")}).`,
                          roomCode: r.code,
                        });
                        return;
                      }
                      onNavigate("host-panel", { roomCode: r.code });
                    }}
                    className={`btn ${r.isFull ? "btn-secondary" : "btn-primary"} btn-sm`}
                  >
                    {r.isFull ? "Acompanhar (Ocupada)" : "Entrar como Guichê"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── Modal Alerta de Sala Ocupada (Prioridades 3 e 4) ── */}
      <Modal open={!!roomWarning} onClose={() => setRoomWarning(null)} maxWidth="420px">
        <div style={{ textAlign: "center", marginBottom: "14px" }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: "50%",
              background: "var(--warn-glow)",
              color: "var(--warn)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              marginBottom: "10px",
            }}
          >
            <AlertCircle size={22} />
          </div>
          <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "var(--text)" }}>
            {roomWarning?.title}
          </h3>
        </div>
        <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5, marginBottom: "20px", textAlign: "center" }}>
          {roomWarning?.message}
        </p>
        <div style={{ display: "flex", gap: "10px" }}>
          <button className="btn btn-secondary" onClick={() => setRoomWarning(null)} style={{ flex: 1 }}>
            Voltar
          </button>
          <button
            className="btn btn-primary"
            onClick={() => {
              const code = roomWarning?.roomCode;
              setRoomWarning(null);
              onNavigate("host-panel", { roomCode: code });
            }}
            style={{ flex: 1 }}
          >
            Entrar como Visualizador
          </button>
        </div>
      </Modal>

      {/* ── Modal Criar Organização ── */}
      <Modal open={showCreateModal} onClose={() => setShowCreateModal(false)} maxWidth="400px">
        <h3 style={{ fontWeight: 700, fontSize: "17px", marginBottom: "16px", color: "var(--text)" }}>
          Nova Instituição
        </h3>
        <input
          className="input"
          placeholder="Nome da instituição..."
          value={newOrgName}
          onChange={(e) => setNewOrgName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleCreateOrg()}
          autoFocus
        />
        {orgError && <p className="error-msg">{orgError}</p>}
        <div style={{ display: "flex", gap: "10px", marginTop: "16px" }}>
          <button className="btn btn-secondary" onClick={() => setShowCreateModal(false)} style={{ flex: 1 }}>
            Cancelar
          </button>
          <button className="btn btn-primary" onClick={handleCreateOrg} disabled={isSubmitting || !newOrgName.trim()} style={{ flex: 1 }}>
            {isSubmitting ? "Criando..." : "Criar"}
          </button>
        </div>
      </Modal>

      {/* ── Modal Configurações da Organização ── */}
      <Modal open={showSettingsModal} onClose={() => setShowSettingsModal(false)} maxWidth="420px">
        <h3 style={{ fontWeight: 700, fontSize: "17px", marginBottom: "16px", color: "var(--text)" }}>
          Configurações da Instituição
        </h3>
        <input
          className="input"
          value={editOrgName}
          onChange={(e) => setEditOrgName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleUpdateOrg()}
        />
        {orgError && <p className="error-msg">{orgError}</p>}
        <div style={{ display: "flex", gap: "10px", marginTop: "16px" }}>
          <button className="btn btn-secondary" onClick={() => setShowSettingsModal(false)} style={{ flex: 1 }}>
            Cancelar
          </button>
          <button className="btn btn-primary" onClick={handleUpdateOrg} disabled={isSubmitting || !editOrgName.trim()} style={{ flex: 1 }}>
            {isSubmitting ? "Salvando..." : "Salvar"}
          </button>
        </div>

        {["admin", "owner"].includes(activeOrg?.role) && (
          <div style={{ borderTop: "1px solid var(--border)", marginTop: "20px", paddingTop: "14px" }}>
            <button
              className="btn btn-danger"
              onClick={() => setDeleteConfirm(true)}
              style={{ width: "100%", padding: "10px", fontSize: "13px" }}
            >
              Excluir Instituição Permanentemente
            </button>
          </div>
        )}
      </Modal>

      {/* Confirmar Exclusão */}
      <ConfirmModal
        open={deleteConfirm}
        title="Excluir Instituição"
        message={`Tem certeza que deseja excluir "${activeOrg?.name}"? Todas as salas e filas serão permanentemente removidas.`}
        confirmText="Sim, excluir"
        danger
        onConfirm={handleDeleteOrg}
        onCancel={() => setDeleteConfirm(false)}
      />

      {/* Modal de Perfil e Personalização da Conta */}
      <ProfileModal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
      />
    </div>
  );
};

export default LandingScreen;
