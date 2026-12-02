/**
 * components/OfflineBanner.jsx
 *
 * Banner discreto que indica ao host que está operando em modo offline.
 * Exibido apenas quando isOffline = true no contexto de auth.
 */
import { useState, useEffect } from "react";
import { useAuth } from "../hooks/useAuth";
import { WifiOff } from "lucide-react";

const OfflineBanner = () => {
  const { isOffline } = useAuth();
  const [isNetworkOffline, setIsNetworkOffline] = useState(!navigator.onLine);

  useEffect(() => {
    const handleOnline = () => setIsNetworkOffline(false);
    const handleOffline = () => setIsNetworkOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Exibe sempre que a rede do dispositivo estiver offline (ou em modo sessão local offline)
  if (!isNetworkOffline && !isOffline) return null;

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        background: "var(--warning)",
        color: "#0c0f14",
        padding: "8px 16px",
        fontSize: "13px",
        fontWeight: 600,
        textAlign: "center",
        zIndex: 300,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "8px",
        boxShadow: "var(--shadow-md)",
      }}
    >
      <WifiOff size={16} />
      <span>
        {isOffline
          ? "Modo Offline ativo — operando com sessão local. Os dados serão sincronizados quando a conexão for restaurada."
          : "Sem conexão com a internet — operando offline. Aguardando reconexão..."}
      </span>
    </div>
  );
};

export default OfflineBanner;
