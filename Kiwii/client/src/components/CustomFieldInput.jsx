/**
 * CustomFieldInput.jsx
 *
 * Renderiza campos dinâmicos no check-in do cliente e no modal de adição manual.
 * Suporta: texto, número, data (formato DD/MM/AAAA com máscara e sem vazamento de ano),
 * seleção (dropdown) e sim/não (checkbox).
 */
import { useRef } from "react";
import { Calendar } from "lucide-react";

/**
 * Aplica máscara brasileira DD/MM/AAAA e impede anos com mais de 4 dígitos.
 */
const formatDateMask = (raw) => {
  if (!raw) return "";
  // Se vier no formato ISO YYYY-MM-DD (ex: do date picker nativo), converte para DD/MM/AAAA
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split("-");
    return `${d}/${m}/${y}`;
  }
  const digits = raw.replace(/\D/g, "").slice(0, 8); // Máximo 8 dígitos (DDMMAAAA)
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4, 8)}`;
};

/**
 * Converte DD/MM/AAAA para YYYY-MM-DD para uso em date picker nativo.
 */
const toIsoDate = (dmy) => {
  if (!dmy || typeof dmy !== "string") return "";
  const parts = dmy.split("/");
  if (parts.length === 3 && parts[2].length === 4) {
    return `${parts[2]}-${parts[1].padStart(2, "0")}-${parts[0].padStart(2, "0")}`;
  }
  return "";
};

const CustomFieldInput = ({ field, value, onChange, disabled }) => {
  const hiddenDateRef = useRef(null);

  const handleDateChange = (inputVal) => {
    const masked = formatDateMask(inputVal);
    onChange(masked);
  };

  const handleNativeDatePick = (isoVal) => {
    if (!isoVal) return;
    const masked = formatDateMask(isoVal);
    onChange(masked);
  };

  return (
    <div style={{ width: "100%" }}>
      <label
        style={{
          fontSize: "12px",
          color: "var(--text-muted)",
          display: "block",
          marginBottom: "6px",
          fontWeight: 600,
        }}
      >
        {field.label} {field.required && <span style={{ color: "var(--danger)" }}>*</span>}
      </label>

      {field.type === "text" && (
        <input
          className="input"
          value={value || ""}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          placeholder={`Digite ${field.label.toLowerCase()}...`}
        />
      )}

      {field.type === "number" && (
        <input
          className="input"
          type="number"
          value={value || ""}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          placeholder="0"
        />
      )}

      {field.type === "date" && (
        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
          <input
            className="input mono"
            type="text"
            inputMode="numeric"
            maxLength={10}
            value={formatDateMask(value || "")}
            onChange={(e) => handleDateChange(e.target.value)}
            disabled={disabled}
            placeholder="DD/MM/AAAA"
            style={{
              paddingRight: "44px",
              minHeight: "44px",
              fontSize: "14px",
              letterSpacing: "0.04em",
            }}
          />
          {/* Botão de abrir calendário nativo como atalho */}
          <button
            type="button"
            onClick={() => {
              if (disabled) return;
              try {
                if (hiddenDateRef.current?.showPicker) {
                  hiddenDateRef.current.showPicker();
                } else {
                  hiddenDateRef.current?.focus();
                  hiddenDateRef.current?.click();
                }
              } catch (_) {
                hiddenDateRef.current?.click();
              }
            }}
            disabled={disabled}
            style={{
              position: "absolute",
              right: "8px",
              top: "50%",
              transform: "translateY(-50%)",
              background: "transparent",
              border: "none",
              color: "var(--text-muted)",
              cursor: disabled ? "not-allowed" : "pointer",
              padding: "6px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
            title="Abrir calendário"
            aria-label="Abrir seletor de data"
          >
            <Calendar size={18} />
          </button>
          {/* Input de data nativo invisível para disparo do picker nativo no celular/desktop */}
          <input
            ref={hiddenDateRef}
            type="date"
            max="9999-12-31"
            min="1900-01-01"
            value={toIsoDate(value || "")}
            onChange={(e) => handleNativeDatePick(e.target.value)}
            disabled={disabled}
            tabIndex={-1}
            aria-hidden="true"
            style={{
              position: "absolute",
              opacity: 0,
              pointerEvents: "none",
              width: "1px",
              height: "1px",
              bottom: 0,
              right: "20px",
            }}
          />
        </div>
      )}

      {field.type === "select" && (
        <select
          className="input"
          value={value || ""}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        >
          <option value="">Selecione...</option>
          {field.options?.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      )}

      {field.type === "checkbox" && (
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: "10px",
            cursor: disabled ? "not-allowed" : "pointer",
            padding: "8px 0",
          }}
        >
          <input
            type="checkbox"
            checked={!!value}
            onChange={(e) => onChange(e.target.checked)}
            disabled={disabled}
            style={{ width: "18px", height: "18px" }}
          />
          <span style={{ fontSize: "14px", color: "var(--text)" }}>Sim / Confirmado</span>
        </label>
      )}
    </div>
  );
};

/**
 * Valida um conjunto de valores contra a configuração de campos.
 * Retorna mensagem de erro se algum campo obrigatório ou data estiver incorreto.
 */
export const validateCustomFields = (fields, values = {}) => {
  for (const field of fields || []) {
    const val = values[field.id];
    const empty = field.type === "checkbox" ? !val : !val?.toString().trim();

    if (field.required && empty) {
      return `Campo obrigatório: ${field.label}`;
    }

    // Se for data e estiver preenchida, valida formato e sanidade de dia/mês/ano
    if (field.type === "date" && !empty) {
      const raw = val.toString().trim();
      const masked = formatDateMask(raw);
      if (masked.length < 10) {
        return `Preencha a data completa (DD/MM/AAAA) em: ${field.label}`;
      }
      const [d, m, y] = masked.split("/").map(Number);
      const parsed = new Date(y, m - 1, d);
      if (
        m < 1 ||
        m > 12 ||
        d < 1 ||
        d > 31 ||
        y < 1900 ||
        y > 2100 ||
        parsed.getFullYear() !== y ||
        parsed.getMonth() !== m - 1 ||
        parsed.getDate() !== d
      ) {
        return `Data inválida em: ${field.label}`;
      }
    }
  }
  return null;
};

export default CustomFieldInput;
