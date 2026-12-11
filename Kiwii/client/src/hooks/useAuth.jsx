/**
 * client/src/hooks/useAuth.jsx
 *
 * Context + hook de autenticação com suporte offline.
 * Autenticação via Email + Senha (magic link removido conforme prioridade).
 *
 * Gerencia:
 *   - Sessão Supabase (login e cadastro com senha)
 *   - Sessão local JWT (fallback offline com sliding expiration)
 *   - Perfil do usuário (user_profiles)
 *   - Organização ativa e role do usuário
 */
import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { supabase } from "../lib/supabase";
import {
  syncProfile,
  fetchMe,
  setAuthToken,
  saveLocalSession,
  clearLocalSession,
  getLocalSession,
  deleteAccountApi,
} from "../lib/api";
import { connectWithAuth, connectAnonymous } from "../lib/socket";

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [session, setSession] = useState(null);
  const [user, setUser] = useState(null);
  const [orgs, setOrgs] = useState([]);
  const [activeOrg, setActiveOrg] = useState(null); // { id, name, role, ... }
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(null);
  const [isOffline, setIsOffline] = useState(false);

  // ── Carrega dados do usuário via sessão local (offline) ─────
  const loadFromLocalSession = useCallback(async () => {
    const localToken = getLocalSession();
    if (!localToken) return false;

    console.log("[auth] Tentando sessão local offline...");
    setAuthToken(null);
    try {
      const { user: userData, organizations, localSession } = await fetchMe();

      if (localSession) saveLocalSession(localSession);

      setUser(userData);
      setOrgs(organizations);
      setIsOffline(true);

      connectWithAuth(localToken);

      const savedOrgId = localStorage.getItem("kiwii_active_org");
      const restoredOrg =
        organizations.find((o) => o.id === savedOrgId) ?? organizations[0] ?? null;
      setActiveOrg(restoredOrg);

      console.log("[auth] Sessão local restaurada com sucesso. Modo OFFLINE.");
      return true;
    } catch (err) {
      console.warn("[auth] Sessão local inválida ou expirada:", err.message);
      clearLocalSession();
      return false;
    }
  }, []);

  // ── Carrega dados do usuário após autenticação ──────────────
  const loadUserData = useCallback(
    async (supabaseSession) => {
      if (!supabaseSession) {
        const offlineOk = await loadFromLocalSession();
        if (!offlineOk) {
          setAuthToken(null);
          setSession(null);
          setUser(null);
          setOrgs([]);
          setActiveOrg(null);
          setIsOffline(false);
        }
        setLoading(false);
        return;
      }

      setSession(supabaseSession);
      setAuthToken(supabaseSession.access_token);
      connectWithAuth(supabaseSession.access_token);
      setIsOffline(false);

      try {
        let { user: userData, organizations, localSession } = await fetchMe();

        if (localSession) saveLocalSession(localSession);

        if (!userData?.profile) {
          const rawName = (
            supabaseSession.user.user_metadata?.full_name ||
            supabaseSession.user.email?.split("@")[0] ||
            "Usuário"
          ).trim();
          const profileName = rawName.length >= 2 ? rawName : "Usuário";
          await syncProfile(profileName);
          const res = await fetchMe();
          userData = res.user;
          organizations = res.organizations;
        }

        setUser(userData);
        setOrgs(organizations);

        const savedOrgId = localStorage.getItem("kiwii_active_org");
        const restoredOrg =
          organizations.find((o) => o.id === savedOrgId) ?? organizations[0] ?? null;
        setActiveOrg(restoredOrg);
      } catch (err) {
        console.error("[auth] Erro ao sincronizar com backend:", err.message);
        await loadFromLocalSession();
      } finally {
        setLoading(false);
      }
    },
    [loadFromLocalSession]
  );

  // ── Inicialização ───────────────────────────────────────────
  useEffect(() => {
    const safetyTimeout = setTimeout(() => {
      setLoading((prev) => {
        if (prev) {
          console.warn("[auth] Timeout de segurança atingido. Liberando tela.");
          return false;
        }
        return false;
      });
    }, 5000);

    const initAuth = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        await loadUserData(data.session);
      } catch (err) {
        console.error("[auth] getSession falhou:", err.message);
        await loadFromLocalSession();
        setLoading(false);
      }
    };

    initAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, newSession) => {
      await loadUserData(newSession);
    });

    return () => {
      clearTimeout(safetyTimeout);
      subscription.unsubscribe();
    };
  }, [loadUserData, loadFromLocalSession]);

  // ── Ações de Autenticação (apenas e-mail + senha) ─────────────
  const translateAuthError = (msg = "") => {
    const m = msg.toLowerCase();
    if (m.includes("invalid login credentials")) return "E-mail ou senha incorretos.";
    if (m.includes("email not confirmed")) return "Confirme seu e-mail antes de entrar. Verifique sua caixa de entrada.";
    if (m.includes("user already registered")) return "Este e-mail já está cadastrado.";
    if (m.includes("password should be at least")) return "A senha deve ter no mínimo 6 caracteres.";
    if (m.includes("rate limit") || m.includes("too many requests"))
      return "Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.";
    if (m.includes("unable to validate email") || m.includes("invalid email"))
      return "Formato de e-mail inválido.";
    return msg || "Erro ao autenticar. Tente novamente.";
  };

  const signInWithEmail = async (email, password) => {
    setAuthError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setAuthError(translateAuthError(error.message));
      return false;
    }
    return true;
  };

  const signUpWithEmail = async (email, password, name) => {
    setAuthError(null);
    const cleanName = (name || "").trim();
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: cleanName },
        emailRedirectTo: window.location.origin,
      },
    });
    if (error) {
      setAuthError(translateAuthError(error.message));
      return false;
    }
    return true;
  };

  const signOut = async () => {
    setAuthToken(null);
    clearLocalSession();
    connectAnonymous();
    setSession(null);
    setUser(null);
    setOrgs([]);
    setActiveOrg(null);
    setIsOffline(false);
    await supabase.auth.signOut().catch(() => {});
    localStorage.removeItem("kiwii_active_org");
  };

  const switchOrg = (org) => {
    setActiveOrg(org);
    if (org?.id) {
      localStorage.setItem("kiwii_active_org", org.id);
    }
  };

  const refreshOrgs = async () => {
    try {
      const { organizations } = await fetchMe();
      setOrgs(organizations);
      if (activeOrg) {
        const updated = organizations.find((o) => o.id === activeOrg.id);
        setActiveOrg(updated ?? organizations[0] ?? null);
      } else if (organizations.length > 0) {
        setActiveOrg(organizations[0]);
      }
    } catch (err) {
      console.error("[auth] refreshOrgs:", err.message);
    }
  };

  const updateProfileName = async (newName) => {
    setAuthError(null);
    const trimmed = (newName || "").trim();
    if (trimmed.length < 2) {
      throw new Error("O nome deve ter no mínimo 2 caracteres.");
    }
    await syncProfile(trimmed);
    try {
      await supabase.auth.updateUser({ data: { full_name: trimmed } });
    } catch (e) {
      console.warn("[auth] updateUser Supabase metadata:", e.message);
    }
    setUser((prev) =>
      prev
        ? {
            ...prev,
            profile: {
              ...(prev.profile || {}),
              name: trimmed,
            },
          }
        : prev
    );
    return true;
  };

  const changePassword = async (currentPassword, newPassword) => {
    setAuthError(null);
    if (!user?.email) throw new Error("Usuário não autenticado.");
    if (isOffline) {
      throw new Error("A alteração de senha requer conexão com a internet.");
    }
    if (!newPassword || newPassword.length < 6) {
      throw new Error("A nova senha deve ter no mínimo 6 caracteres.");
    }
    if (currentPassword === newPassword) {
      throw new Error("A nova senha deve ser diferente da senha atual.");
    }

    // 1. Valida senha atual
    const { error: verifyErr } = await supabase.auth.signInWithPassword({
      email: user.email,
      password: currentPassword,
    });
    if (verifyErr) {
      throw new Error("A senha atual informada está incorreta.");
    }

    // 2. Atualiza para nova senha
    const { error: updateErr } = await supabase.auth.updateUser({
      password: newPassword,
    });
    if (updateErr) {
      throw new Error(updateErr.message || "Erro ao atualizar senha.");
    }
    return true;
  };

  const deleteAccount = async (currentPassword) => {
    setAuthError(null);
    if (!user?.id) throw new Error("Usuário não autenticado.");

    // Se estiver online com senha, valida antes
    if (!isOffline && currentPassword && user.email) {
      const { error: verifyErr } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      });
      if (verifyErr) {
        throw new Error("Senha incorreta. Confirmação de exclusão falhou.");
      }
    }

    await deleteAccountApi();
    await signOut();
    return true;
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        orgs,
        activeOrg,
        loading,
        authError,
        isOffline,
        setAuthError,
        signInWithEmail,
        signUpWithEmail,
        signOut,
        switchOrg,
        refreshOrgs,
        updateProfileName,
        changePassword,
        deleteAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth deve ser usado dentro de um AuthProvider");
  return ctx;
};
