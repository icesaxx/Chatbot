import { useEffect, useState } from "react";
import {
  getStoredLibreChatToken,
  getStoredLibreChatUser,
  LIBRECHAT_SESSION_EVENT,
  type LibreChatUser,
} from "../services/libreChatApi";

type LibreChatSession = {
  token: string;
  user: LibreChatUser | null;
};

const readLibreChatSession = (): LibreChatSession => ({
  token: getStoredLibreChatToken(),
  user: getStoredLibreChatUser(),
});

export const getLibreChatDisplayName = (user: LibreChatUser | null) =>
  user?.name?.trim() || user?.username?.trim() || user?.email?.trim() || "there";

export const getLibreChatInitial = (user: LibreChatUser | null) =>
  getLibreChatDisplayName(user).charAt(0).toUpperCase();

const useLibreChatSession = () => {
  const [session, setSession] = useState<LibreChatSession>(readLibreChatSession);

  useEffect(() => {
    const refreshSession = () => setSession(readLibreChatSession());

    window.addEventListener(LIBRECHAT_SESSION_EVENT, refreshSession);
    window.addEventListener("storage", refreshSession);

    return () => {
      window.removeEventListener(LIBRECHAT_SESSION_EVENT, refreshSession);
      window.removeEventListener("storage", refreshSession);
    };
  }, []);

  return session;
};

export default useLibreChatSession;
