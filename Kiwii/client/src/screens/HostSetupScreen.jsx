/**
 * screens/HostSetupScreen.jsx
 *
 * Configuração de sala — Kiwii Design System v3.0
 * Unifica Prioridades Altas (Intercalação, Guichês, Responsável/RBAC)
 * e Médias (Template persistente da instituição, Campos personalizados).
 */
import { useState, useEffect } from "react";
import {
  ArrowLeft,
  User,
  X,
  AlertTriangle,
  Loader2,
  Plus,
  Shuffle,
  Save,
  Check,
  Clock,
  Layers,
} from "lucide-react";
import { apiFetch, fetchQueueTemplate, saveQueueTemplate, createSavedRoom, updateSavedRoom } from "../lib/api";
import { useAuth } from "../hooks/useAuth";

const PRIORITY_OPTIONS = [
  { value: 3, label: "Alta", color: "var(--danger)" },
  { value: 2, label: "Média", color: "var(--warn)" },
  { value: 1, label: "Baixa", color: "var(--success)" },
];

const ROLE_LABELS = { owner: "Admin", admin: "Admin", operator: "Operador" };

const FIELD_TYPES = [
  { value: "text", label: "Texto" },
  { value: "number", label: "Número" },
  { value: "date", label: "Data" },
  { value: "select", label: "Seleção (lista)" },
  { value: "checkbox", label: "Sim/Não" },
];

const getPriority = (p) => PRIORITY_OPTIONS.find((o) => o.value === p) || PRIORITY_OPTIONS[2];
const genId = () => Math.random().toString(36).slice(2, 9);

const PriorityDot = ({ color }) => (
  <span
    style={{
      width: 8,
      height: 8,
      borderRadius: "50%",
      background: color,
      display: "inline-block",
      flexShrink: 0,
    }}
  />
);

const HostSetupScreen = ({ onRoomCreated, onBack, initialSavedRoom }) => {
  const { user, activeOrg } = useAuth();
  const operatorName = user?.profile?.name ?? user?.email ?? "";

  const [roomName, setRoomName] = useState(initialSavedRoom?.name || "");
  const [highBatchSize, setHighBatchSize] = useState(
    initialSavedRoom?.priority_rules?.highBatchSize ?? initialSavedRoom?.priorityRules?.highBatchSize ?? 3
  );
  const [medBatchSize, setMedBatchSize] = useState(
    initialSavedRoom?.priority_rules?.medBatchSize ?? initialSavedRoom?.priorityRules?.medBatchSize ?? 2
  );
  const [saveAsPermanent, setSaveAsPermanent] = useState(!initialSavedRoom);

  const [categories, setCategories] = useState(() => {
    if (initialSavedRoom?.categories?.length) return initialSavedRoom.categories;
    try {
      if (activeOrg?.id) {
        const saved = localStorage.getItem(`kiwii_org_template_${activeOrg.id}`);
        if (saved) return JSON.parse(saved);
      }
    } catch {}
    return [
      { name: "Atendimento Geral", priority: 1, tma: 10 },
      { name: "Prioritário", priority: 3, tma: 5 },
    ];
  });
  const [newCat, setNewCat] = useState({ name: "", priority: 2 });

  const [counters, setCounters] = useState(() => {
    if (initialSavedRoom?.counters?.length) return initialSavedRoom.counters;
    return [{ id: genId(), name: "Guichê 1" }];
  });
  const [newCounterName, setNewCounterName] = useState("");

  const [customFields, setCustomFields] = useState(
    initialSavedRoom?.custom_fields || initialSavedRoom?.customFields || []
  );
  const [newField, setNewField] = useState({
    label: "",
    type: "text",
    required: false,
    options: "",
    hasRule: false,
    ruleCondition: "age_gte",
    ruleValue: "60",
    ruleTargetPriority: 3,
  });

  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [savedTemplateMsg, setSavedTemplateMsg] = useState(false);

  // Carrega modelo persistente da instituição (Média 2)
  useEffect(() => {
    if (!activeOrg?.id) return;
    let isMounted = true;
    fetchQueueTemplate(activeOrg.id)
      .then((data) => {
        if (!isMounted) return;
        const cats = data?.categories || data;
        if (Array.isArray(cats) && cats.length > 0) {
          setCategories(cats);
          try {
            localStorage.setItem(
              `kiwii_org_template_${activeOrg.id}`,
              JSON.stringify(cats)
            );
          } catch {}
        }
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [activeOrg?.id]);

  const handleSaveAsDefault = async () => {
    if (!activeOrg?.id || categories.length === 0) return;
    try {
      await saveQueueTemplate(activeOrg.id, categories);
      localStorage.setItem(
        `kiwii_org_template_${activeOrg.id}`,
        JSON.stringify(categories)
      );
      setSavedTemplateMsg(true);
      setTimeout(() => setSavedTemplateMsg(false), 2500);
    } catch (err) {
      setError("Erro ao salvar padrão: " + err.message);
    }
  };

  const addCategory = () => {
    if (!newCat.name.trim()) return;
    if (categories.find((c) => c.name.toLowerCase() === newCat.name.toLowerCase())) {
      setError("Já existe uma categoria com esse nome.");
      return;
    }
    const updated = [...categories, { ...newCat, name: newCat.name.trim() }];
    setCategories(updated);
    setNewCat({ name: "", priority: 2 });
    setError("");
  };

  const removeCategory = (index) => {
    setCategories(categories.filter((_, i) => i !== index));
  };

  const addCounter = () => {
    if (!newCounterName.trim()) return;
    setCounters([...counters, { id: genId(), name: newCounterName.trim() }]);
    setNewCounterName("");
  };

  const removeCounter = (id) => {
    setCounters(counters.filter((c) => c.id !== id));
  };

  const addField = () => {
    if (!newField.label.trim()) return;
    const fieldObj = {
      id: genId(),
      label: newField.label.trim(),
      type: newField.type,
      required: newField.required,
      options:
        newField.type === "select"
          ? newField.options.split(",").map((o) => o.trim()).filter(Boolean)
          : undefined,
    };

    if (newField.hasRule) {
      fieldObj.priorityRule = {
        condition: newField.ruleCondition,
        value: newField.ruleValue,
        targetPriority: parseInt(newField.ruleTargetPriority, 10) || 3,
      };
    }

    setCustomFields([...customFields, fieldObj]);
    setNewField({
      label: "",
      type: "text",
      required: false,
      options: "",
      hasRule: false,
      ruleCondition: "age_gte",
      ruleValue: "60",
      ruleTargetPriority: 3,
    });
  };

  const removeField = (id) => {
    setCustomFields(customFields.filter((f) => f.id !== id));
  };

  const createRoom = async () => {
    if (!activeOrg) {
      setError("Selecione uma organização antes de criar uma sala.");
      return;
    }
    if (!roomName.trim()) {
      setError("Nome da sala é obrigatório.");
      return;
    }
    if (categories.length === 0) {
      setError("Adicione ao menos uma categoria.");
      return;
    }
    if (counters.length === 0) {
      setError("Adicione ao menos um guichê.");
      return;
    }
    setError("");
    setLoading(true);

    try {
      // Salva template no banco e localmente em segundo plano
      saveQueueTemplate(activeOrg.id, categories).catch(() => {});
      try {
        localStorage.setItem(
          `kiwii_org_template_${activeOrg.id}`,
          JSON.stringify(categories)
        );
      } catch {}

      const isAdmin = ["admin", "owner"].includes(activeOrg.role);

      if (isAdmin && saveAsPermanent) {
        try {
          await createSavedRoom(activeOrg.id, {
            name: roomName.trim(),
            deskCount: counters.length,
            categories,
            customFields,
            highBatchSize: Math.max(0, parseInt(highBatchSize, 10) || 0),
            medBatchSize: Math.max(0, parseInt(medBatchSize, 10) || 0),
          });
        } catch {}
      }

      const data = await apiFetch("/api/rooms", {
        method: "POST",
        orgId: activeOrg.id,
        body: JSON.stringify({
          name: roomName.trim(),
          categories,
          counters,
          customFields,
          highBatchSize: Math.max(0, parseInt(highBatchSize, 10) || 0),
          medBatchSize: Math.max(0, parseInt(medBatchSize, 10) || 0),
        }),
      });

      onRoomCreated(data.code, data.room);
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  };

  const handleSaveOnlyPermanent = async () => {
    if (!roomName.trim()) {
      setError("Informe o nome da sala permanente.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const payload = {
        name: roomName.trim(),
        deskCount: counters.length,
        categories,
        counters,
        customFields,
        priorityRules: {
          highBatchSize: Math.max(0, parseInt(highBatchSize, 10) || 0),
          medBatchSize: Math.max(0, parseInt(medBatchSize, 10) || 0),
        },
      };

      if (initialSavedRoom?.id) {
        await updateSavedRoom(activeOrg.id, initialSavedRoom.id, payload);
        alert("Configurações da sala permanente atualizadas com sucesso!");
      } else {
        await createSavedRoom(activeOrg.id, payload);
        alert("Sala permanente salva com sucesso!");
      }
      onBack();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--bg)",
        padding: "24px",
        maxWidth: "640px",
        margin: "0 auto",
      }}
    >
      <div className="animate-fade">
        {/* Header */}
        <div style={{ paddingTop: "16px", marginBottom: "28px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: "8px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span className="display" style={{ fontSize: "18px", fontWeight: 800 }}>
                Kiwi<span style={{ color: "var(--accent)" }}>i</span>
              </span>
              <span className="tag">Host</span>
            </div>
            <button className="btn" onClick={onBack} style={{ padding: "7px 14px", fontSize: "13px" }}>
              <ArrowLeft size={14} /> Voltar
            </button>
          </div>
          <h1 style={{ fontSize: "1.5rem" }}>
            {initialSavedRoom ? "Editar Configurações da Sala" : "Configurar Sala"}
          </h1>
          <p style={{ color: "var(--text-muted)", fontSize: "13px", marginTop: "4px" }}>
            Defina guichês, categorias, prioridades e dados exigidos dos clientes
          </p>
        </div>

        {/* Quem está operando — vem da conta logada (Alta 4) */}
        <div className="card" style={{ padding: "18px", marginBottom: "24px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "10px" }}>
            <User size={15} color="var(--text-muted)" />
            <p
              className="mono"
              style={{
                fontSize: "11px",
                color: "var(--text-muted)",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              Responsável pela Sala
            </p>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              flexWrap: "wrap",
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: "14px" }}>{operatorName}</div>
              <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                {activeOrg?.name || "Nenhuma organização selecionada"}
              </div>
            </div>
            {activeOrg && (
              <span className="tag" style={{ fontSize: "11px" }}>
                {ROLE_LABELS[activeOrg.role] || activeOrg.role}
              </span>
            )}
          </div>
          <p style={{ fontSize: "11px", color: "var(--text-dim)", marginTop: "10px" }}>
            Suas ações ficam registradas nos logs de auditoria (visíveis para Administradores).
          </p>
        </div>

        {/* Nome da sala */}
        <div style={{ marginBottom: "24px" }}>
          <label
            className="mono"
            style={{
              display: "block",
              fontSize: "11px",
              color: "var(--text-muted)",
              textTransform: "uppercase",
              letterSpacing: "0.08em",
              marginBottom: "8px",
            }}
          >
            Nome da Sala
          </label>
          <input
            className="input"
            placeholder="ex: Clínica Central — Turno Manhã"
            value={roomName}
            onChange={(e) => {
              setRoomName(e.target.value);
              setError("");
            }}
          />
        </div>

        {/* Regra de intercalação de prioridade (Alta 1) */}
        <div style={{ marginBottom: "24px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
            <Shuffle size={15} color="var(--text-muted)" />
            <label
              className="mono"
              style={{
                fontSize: "11px",
                color: "var(--text-muted)",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              Regra de Prioridade Intercalada
            </label>
          </div>
          <div
            className="card"
            style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "13px", color: "var(--text)" }}>Chamar</span>
              <input
                className="input"
                type="number"
                min={0}
                max={50}
                value={highBatchSize}
                onChange={(e) => setHighBatchSize(e.target.value)}
                style={{ width: "72px", textAlign: "center" }}
              />
              <span style={{ fontSize: "13px", color: "var(--text-muted)" }}>
                senhas de prioridade <strong style={{ color: "var(--danger)" }}>Alta</strong>,
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "13px", color: "var(--text)" }}>depois</span>
              <input
                className="input"
                type="number"
                min={0}
                max={50}
                value={medBatchSize}
                onChange={(e) => setMedBatchSize(e.target.value)}
                style={{ width: "72px", textAlign: "center" }}
              />
              <span style={{ fontSize: "13px", color: "var(--text-muted)" }}>
                senhas de prioridade <strong style={{ color: "var(--warn)" }}>Média</strong>, antes de alternar com 1 de prioridade <strong style={{ color: "var(--success)" }}>Baixa</strong>.
              </span>
            </div>
          </div>
          <p style={{ fontSize: "11px", color: "var(--text-dim)", marginTop: "8px" }}>
            Intercalação em cascata (Alta → Média → Baixa). Evita que senhas de menor prioridade fiquem bloqueadas indefinidamente.
          </p>
        </div>

        {/* Categorias (Alta 1 & Média 2) */}
        <div style={{ marginBottom: "24px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: "12px",
            }}
          >
            <label
              className="mono"
              style={{
                fontSize: "11px",
                color: "var(--text-muted)",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              Categorias de Atendimento
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              {savedTemplateMsg && (
                <span
                  style={{
                    fontSize: "12px",
                    color: "var(--success)",
                    display: "flex",
                    alignItems: "center",
                    gap: "4px",
                    fontWeight: 600,
                  }}
                >
                  <Check size={14} /> Padrão salvo!
                </span>
              )}
              <button
                type="button"
                onClick={handleSaveAsDefault}
                className="btn btn-secondary"
                style={{ fontSize: "11px", padding: "4px 10px", gap: "5px" }}
                title="Salvar categorias atuais como modelo padrão da instituição"
              >
                <Save size={12} /> Salvar como Padrão
              </button>
              <span className="tag">{categories.length}</span>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "14px" }}>
            {categories.map((cat, i) => {
              const p = getPriority(cat.priority);
              return (
                <div
                  key={i}
                  className="card animate-slide"
                  style={{
                    padding: "12px 16px",
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    animationDelay: `${i * 0.04}s`,
                  }}
                >
                  <PriorityDot color={p.color} />
                  <span style={{ fontSize: "12px", color: "var(--text-muted)", minWidth: "42px" }}>
                    {p.label}
                  </span>
                  <span style={{ flex: 1, fontWeight: 600, fontSize: "14px" }}>{cat.name}</span>
                  <span
                    className="tag"
                    style={{
                      fontSize: "11px",
                      color: "var(--primary)",
                      background: "var(--primary-muted)",
                      borderColor: "var(--primary-muted)",
                      fontWeight: 600,
                    }}
                  >
                    ⚡ TMA Dinâmico
                  </span>
                  <button
                    className="btn"
                    onClick={() => removeCategory(i)}
                    style={{ padding: "6px", color: "var(--danger)", background: "transparent", border: "none" }}
                    aria-label="Remover categoria"
                  >
                    <X size={16} />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="card" style={{ padding: "16px" }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 130px",
                gap: "10px",
                alignItems: "end",
                marginBottom: "10px",
              }}
            >
              <div>
                <label
                  className="mono"
                  style={{ fontSize: "11px", color: "var(--text-muted)", display: "block", marginBottom: "6px" }}
                >
                  Nome da Categoria
                </label>
                <input
                  className="input"
                  placeholder="ex: Retorno, Consulta, Triagem..."
                  value={newCat.name}
                  onChange={(e) => setNewCat({ ...newCat, name: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && addCategory()}
                />
              </div>
              <div>
                <label
                  className="mono"
                  style={{ fontSize: "11px", color: "var(--text-muted)", display: "block", marginBottom: "6px" }}
                >
                  Prioridade
                </label>
                <select
                  className="input"
                  value={newCat.priority}
                  onChange={(e) => setNewCat({ ...newCat, priority: parseInt(e.target.value, 10) })}
                >
                  {PRIORITY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p style={{ fontSize: "11px", color: "var(--text-muted)", margin: "4px 0 12px" }}>
              ⏱️ <strong>TMA 100% Automático:</strong> o tempo médio de atendimento é dinâmico e calculado pelo sistema com base na velocidade real dos atendimentos do dia.
            </p>
            <button
              className="btn"
              onClick={addCategory}
              style={{ width: "100%", padding: "10px", fontSize: "13px" }}
            >
              <Plus size={15} /> Adicionar Categoria
            </button>
          </div>
        </div>

        {/* Guichês / Balcões (Alta 5) */}
        <div style={{ marginBottom: "24px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: "12px",
            }}
          >
            <label
              className="mono"
              style={{
                fontSize: "11px",
                color: "var(--text-muted)",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              Guichês / Balcões de Atendimento
            </label>
            <span className="tag">{counters.length}</span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "14px" }}>
            {counters.map((c) => (
              <div
                key={c.id}
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  color: "var(--text)",
                  padding: "8px 12px",
                  borderRadius: "999px",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  fontWeight: 600,
                  fontSize: "13px",
                }}
              >
                {c.name}
                {counters.length > 1 && (
                  <button
                    onClick={() => removeCounter(c.id)}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "var(--danger)",
                      cursor: "pointer",
                      display: "flex",
                      padding: 0,
                    }}
                    aria-label="Remover guichê"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <input
              className="input"
              placeholder="ex: Balcão 2, Guichê Preferencial..."
              value={newCounterName}
              onChange={(e) => setNewCounterName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addCounter()}
            />
            <button
              className="btn"
              onClick={addCounter}
              style={{ padding: "0 20px", fontSize: "13px", whiteSpace: "nowrap" }}
            >
              <Plus size={15} /> Adicionar
            </button>
          </div>
        </div>

        {/* Campos personalizados no Check-in (Média 5) */}
        <div style={{ marginBottom: "24px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: "12px",
            }}
          >
            <label
              className="mono"
              style={{
                fontSize: "11px",
                color: "var(--text-muted)",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              Campos Personalizados no Check-in
            </label>
            <span className="tag">{customFields.length}</span>
          </div>
          <p style={{ fontSize: "12px", color: "var(--text-dim)", marginBottom: "12px" }}>
            Além do nome, você pode solicitar dados complementares (idade, CPF, tipo de exame...) no check-in do cliente.
          </p>

          {customFields.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "14px" }}>
              {customFields.map((f) => {
                const rule = f.priorityRule;
                let ruleDesc = null;
                if (rule && rule.condition) {
                  const pName = rule.targetPriority === 3 ? "Alta" : rule.targetPriority === 2 ? "Média" : "Baixa";
                  if (f.type === "date") {
                    const sym = rule.condition === "age_gte" ? "≥" : "≤";
                    ruleDesc = `Idade ${sym} ${rule.value || 60} anos ➔ Prioridade ${pName}`;
                  } else if (f.type === "number") {
                    const sym = rule.condition === "gte" ? "≥" : rule.condition === "lte" ? "≤" : "=";
                    ruleDesc = `Valor ${sym} ${rule.value} ➔ Prioridade ${pName}`;
                  } else if (f.type === "checkbox") {
                    ruleDesc = `Marcado ➔ Prioridade ${pName}`;
                  } else if (f.type === "select" || f.type === "text") {
                    ruleDesc = `"${rule.value}" ➔ Prioridade ${pName}`;
                  }
                }

                return (
                  <div
                    key={f.id}
                    className="card"
                    style={{ padding: "10px 14px", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}
                  >
                    <span className="tag" style={{ minWidth: "84px", justifyContent: "center" }}>
                      {FIELD_TYPES.find((t) => t.value === f.type)?.label}
                    </span>
                    <span style={{ flex: 1, fontWeight: 600, fontSize: "13px" }}>{f.label}</span>
                    {ruleDesc && (
                      <span
                        className="tag"
                        style={{
                          background: "var(--primary-muted)",
                          color: "var(--primary)",
                          fontSize: "11px",
                          fontWeight: 600,
                        }}
                      >
                        ⚡ {ruleDesc}
                      </span>
                    )}
                    {f.required && (
                      <span
                        className="tag"
                        style={{
                          background: "var(--danger-glow)",
                          color: "var(--danger)",
                          borderColor: "var(--danger-glow)",
                          fontSize: "10px",
                        }}
                      >
                        Obrigatório
                      </span>
                    )}
                    <button
                      className="btn"
                      onClick={() => removeField(f.id)}
                      style={{ padding: "6px", color: "var(--danger)", background: "transparent", border: "none" }}
                      aria-label="Remover campo"
                    >
                      <X size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="card" style={{ padding: "16px" }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 130px",
                gap: "10px",
                marginBottom: "10px",
              }}
            >
              <div>
                <label
                  className="mono"
                  style={{ fontSize: "11px", color: "var(--text-muted)", display: "block", marginBottom: "6px" }}
                >
                  Rótulo do Campo
                </label>
                <input
                  className="input"
                  placeholder="ex: Data de Nascimento, CPF, Exame..."
                  value={newField.label}
                  onChange={(e) => setNewField({ ...newField, label: e.target.value })}
                />
              </div>
              <div>
                <label
                  className="mono"
                  style={{ fontSize: "11px", color: "var(--text-muted)", display: "block", marginBottom: "6px" }}
                >
                  Tipo
                </label>
                <select
                  className="input"
                  value={newField.type}
                  onChange={(e) => {
                    const newType = e.target.value;
                    setNewField({
                      ...newField,
                      type: newType,
                      ruleCondition: newType === "date" ? "age_gte" : newType === "number" ? "gte" : newType === "checkbox" ? "checked" : "eq",
                      ruleValue: newType === "date" ? "60" : "1",
                    });
                  }}
                >
                  {FIELD_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {newField.type === "select" && (
              <div style={{ marginBottom: "10px" }}>
                <label
                  className="mono"
                  style={{ fontSize: "11px", color: "var(--text-muted)", display: "block", marginBottom: "6px" }}
                >
                  Opções (separadas por vírgula)
                </label>
                <input
                  className="input"
                  placeholder="ex: Sim, Não, Não sei"
                  value={newField.options}
                  onChange={(e) => setNewField({ ...newField, options: e.target.value })}
                />
              </div>
            )}

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                marginBottom: "12px",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={newField.required}
                onChange={(e) => setNewField({ ...newField, required: e.target.checked })}
              />
              <span style={{ fontSize: "13px", color: "var(--text-muted)" }}>Obrigatório</span>
            </label>

            {/* Regra de Prioridade Automática Customizável */}
            <div
              style={{
                background: "var(--surface)",
                border: "1px dashed var(--border)",
                borderRadius: "8px",
                padding: "12px",
                marginBottom: "14px",
              }}
            >
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  cursor: "pointer",
                  fontWeight: 600,
                  fontSize: "13px",
                  color: "var(--text)",
                }}
              >
                <input
                  type="checkbox"
                  checked={newField.hasRule}
                  onChange={(e) =>
                    setNewField({
                      ...newField,
                      hasRule: e.target.checked,
                      ruleCondition: newField.type === "date" ? "age_gte" : newField.type === "number" ? "gte" : newField.type === "checkbox" ? "checked" : "eq",
                      ruleValue: newField.type === "date" ? "60" : "1",
                    })
                  }
                />
                ⚡ Definir Regra de Prioridade Automática para este campo
              </label>

              {newField.hasRule && (
                <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "8px" }}>
                  <p style={{ fontSize: "11px", color: "var(--text-muted)", margin: 0 }}>
                    Clientes que atenderem a este critério no check-in receberão a prioridade configurada automaticamente.
                  </p>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "10px", alignItems: "end" }}>
                    {/* Condição baseada no tipo */}
                    {newField.type === "date" && (
                      <div>
                        <label className="mono" style={{ fontSize: "10px", color: "var(--text-muted)", display: "block", marginBottom: "4px" }}>
                          Se a idade for:
                        </label>
                        <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                          <select
                            className="input"
                            value={newField.ruleCondition}
                            onChange={(e) => setNewField({ ...newField, ruleCondition: e.target.value })}
                            style={{ fontSize: "12px" }}
                          >
                            <option value="age_gte">Maior ou igual (≥)</option>
                            <option value="age_lte">Menor ou igual (≤)</option>
                          </select>
                          <input
                            className="input"
                            type="number"
                            min="0"
                            max="120"
                            placeholder="60"
                            value={newField.ruleValue}
                            onChange={(e) => setNewField({ ...newField, ruleValue: e.target.value })}
                            style={{ fontSize: "12px", width: "70px" }}
                          />
                          <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>anos</span>
                        </div>
                      </div>
                    )}

                    {newField.type === "number" && (
                      <div>
                        <label className="mono" style={{ fontSize: "10px", color: "var(--text-muted)", display: "block", marginBottom: "4px" }}>
                          Se o número for:
                        </label>
                        <div style={{ display: "flex", gap: "6px" }}>
                          <select
                            className="input"
                            value={newField.ruleCondition}
                            onChange={(e) => setNewField({ ...newField, ruleCondition: e.target.value })}
                            style={{ fontSize: "12px" }}
                          >
                            <option value="gte">Maior ou igual (≥)</option>
                            <option value="lte">Menor ou igual (≤)</option>
                            <option value="eq">Igual (=)</option>
                          </select>
                          <input
                            className="input"
                            type="number"
                            placeholder="Valor"
                            value={newField.ruleValue}
                            onChange={(e) => setNewField({ ...newField, ruleValue: e.target.value })}
                            style={{ fontSize: "12px", width: "80px" }}
                          />
                        </div>
                      </div>
                    )}

                    {newField.type === "checkbox" && (
                      <div>
                        <label className="mono" style={{ fontSize: "10px", color: "var(--text-muted)", display: "block", marginBottom: "4px" }}>
                          Condição:
                        </label>
                        <div style={{ fontSize: "12px", fontWeight: 600, padding: "8px 0", color: "var(--primary)" }}>
                          Quando a opção estiver Marcada (Sim)
                        </div>
                      </div>
                    )}

                    {(newField.type === "select" || newField.type === "text") && (
                      <div>
                        <label className="mono" style={{ fontSize: "10px", color: "var(--text-muted)", display: "block", marginBottom: "4px" }}>
                          Se o valor for igual a:
                        </label>
                        <input
                          className="input"
                          placeholder="ex: Gestante, PCD, Urgência..."
                          value={newField.ruleValue}
                          onChange={(e) => setNewField({ ...newField, ruleValue: e.target.value })}
                          style={{ fontSize: "12px" }}
                        />
                      </div>
                    )}

                    {/* Prioridade resultante */}
                    <div>
                      <label className="mono" style={{ fontSize: "10px", color: "var(--text-muted)", display: "block", marginBottom: "4px" }}>
                        Atribuir Prioridade:
                      </label>
                      <select
                        className="input"
                        value={newField.ruleTargetPriority}
                        onChange={(e) => setNewField({ ...newField, ruleTargetPriority: parseInt(e.target.value, 10) })}
                        style={{ fontSize: "12px" }}
                      >
                        <option value="3">Alta (Emergencial / Preferencial)</option>
                        <option value="2">Média (Intermediário)</option>
                        <option value="1">Baixa (Geral / Rotina)</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <button
              className="btn"
              onClick={addField}
              style={{ width: "100%", padding: "10px", fontSize: "13px" }}
            >
              <Plus size={15} /> Adicionar Campo
            </button>
          </div>
        </div>

        {error && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              background: "var(--danger-glow)",
              border: "1px solid var(--danger-glow)",
              borderRadius: "8px",
              padding: "12px 16px",
              color: "var(--danger)",
              fontSize: "13px",
              marginBottom: "16px",
            }}
          >
            <AlertTriangle size={15} style={{ flexShrink: 0 }} /> {error}
          </div>
        )}

        {["admin", "owner"].includes(activeOrg?.role) && (
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              marginBottom: "16px",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={saveAsPermanent}
              onChange={(e) => setSaveAsPermanent(e.target.checked)}
            />
            <span style={{ fontSize: "13px", color: "var(--text)" }}>
              Salvar como modelo permanente na instituição (para atendentes abrirem o dia sem reconfigurar)
            </span>
          </label>
        )}

        <div style={{ display: "flex", gap: "10px" }}>
          {["admin", "owner"].includes(activeOrg?.role) && (
            <button
              className="btn btn-secondary"
              onClick={handleSaveOnlyPermanent}
              disabled={loading}
              style={{ flex: 1, padding: "16px", fontSize: "14px", fontWeight: 600 }}
            >
              <Save size={16} /> Salvar Modelo Permanente
            </button>
          )}
          <button
            className="btn btn-primary"
            onClick={createRoom}
            disabled={loading}
            style={{ flex: 2, padding: "16px", fontSize: "15px", fontWeight: 700 }}
          >
            {loading ? (
              <>
                <Loader2 size={17} className="spin" /> Iniciando...
              </>
            ) : (
              <>
                <Layers size={17} /> Criar Sala e Iniciar Dia
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default HostSetupScreen;
