type LibreChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

type SendLibreChatMessageParams = {
  text: string;
  conversationId: string | null;
  parentMessageId: string;
  token?: string;
};

type SendLibreChatMessageResult = {
  text: string;
  conversationId: string | null;
  parentMessageId: string;
};

type LibreChatUser = {
  name?: string;
  username?: string;
  email?: string;
};

type LibreChatLoginResult = {
  token: string;
  user?: LibreChatUser;
  message?: string;
};

type LibreChatSpeechToTextResult = {
  text: string;
};

type RegisterLibreChatUserParams = {
  name: string;
  username: string;
  email: string;
  password: string;
};

const NO_PARENT_MESSAGE_ID = "00000000-0000-0000-0000-000000000000";
const LIBRECHAT_TOKEN_STORAGE_KEY = "agga.librechat.token";
const LIBRECHAT_USER_STORAGE_KEY = "agga.librechat.user";
const LIBRECHAT_SESSION_EVENT = "agga:librechat-session";
const CHAT_BRIDGE_URL = "/api/chat";
const LIBRECHAT_ENDPOINT = "IRD Chat";
const LIBRECHAT_ENDPOINT_TYPE = "custom";
const LIBRECHAT_MODEL = "IRD Chat Assistant Helper";

const createMessageId = () => crypto.randomUUID();

const parseLibreChatStream = (streamText: string): SendLibreChatMessageResult => {
  let text = "";
  let conversationId: string | null = null;
  let parentMessageId = NO_PARENT_MESSAGE_ID;
  let streamError = "";

  streamText.split("\n\n").forEach((rawEvent) => {
    const eventName = rawEvent
      .split("\n")
      .find((line) => line.startsWith("event:"))
      ?.replace(/^event:\s?/, "")
      .trim();
    const dataLines = rawEvent
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.replace(/^data:\s?/, ""));

    dataLines.forEach((line) => {
      if (!line || line === "[DONE]") {
        return;
      }

      try {
        const data = JSON.parse(line);
        const errorText = data.message ?? data.error ?? data.text;

        if (eventName === "error" && typeof errorText === "string") {
          streamError = errorText;
          return;
        }

        const isUserEcho =
          data.isCreatedByUser === true ||
          data.message?.isCreatedByUser === true ||
          data.role === "user" ||
          data.message?.role === "user" ||
          data.sender === "User";

        const extractText = (value: unknown): string | null => {
          if (typeof value === "string") {
            return value;
          }

          if (Array.isArray(value)) {
            const joined = value
              .map((entry) => extractText(entry))
              .filter((entry): entry is string => Boolean(entry))
              .join("\n");
            return joined || null;
          }

          if (value && typeof value === "object") {
            const record = value as Record<string, unknown>;
            if (typeof record.text === "string") {
              return record.text;
            }
            if (typeof record.content === "string") {
              return record.content;
            }
            if (typeof record.message === "string") {
              return record.message;
            }
            if (record.message && typeof record.message === "object") {
              const nestedText = extractText(record.message);
              if (nestedText) {
                return nestedText;
              }
            }
            if (record.content && typeof record.content === "object") {
              const nestedText = extractText(record.content);
              if (nestedText) {
                return nestedText;
              }
            }
          }

          return null;
        };

        const candidateText = [
          data.responseMessage,
          data.finalMessage,
          data.message,
          data.choices?.[0]?.message,
          data.choices?.[0]?.delta,
          data.result,
          data.response,
          data.text,
          data.content,
          data.message?.content,
        ]
          .map((entry) => extractText(entry))
          .find((entry): entry is string => Boolean(entry));

        const nextText = isUserEcho ? "" : candidateText;

        if (typeof nextText === "string") {
          text = nextText;
        }

        conversationId = data.conversation?.conversationId ?? data.conversationId ?? conversationId;
        parentMessageId =
          data.responseMessage?.messageId ?? data.message?.messageId ?? data.messageId ?? parentMessageId;
      } catch {
        if (eventName === "error") {
          streamError = line;
        } else {
          text += line;
        }
      }
    });
  });

  if (streamError) {
    throw new Error(streamError);
  }

  return { text, conversationId, parentMessageId };
};

export const createWelcomeMessages = (): LibreChatMessage[] => [
  {
    id: createMessageId(),
    role: "assistant",
    text: "Hi, I am IRD Assistant. Ask me anything and I will connect to LibreChat when your backend session is ready.",
  },
];

export const sendLibreChatMessage = async ({
  text,
  conversationId,
  parentMessageId,
  token,
}: SendLibreChatMessageParams): Promise<SendLibreChatMessageResult> => {
  const userMessageId = createMessageId();

  const headers: HeadersInit = {
    "Content-Type": "application/json",
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(CHAT_BRIDGE_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({
      text,
      sender: "User",
      isCreatedByUser: true,
      conversationId,
      parentMessageId,
      messageId: userMessageId,
      endpoint: LIBRECHAT_ENDPOINT,
      endpointType: LIBRECHAT_ENDPOINT_TYPE,
      model: LIBRECHAT_MODEL,
      key: "",
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    throw new Error(errorText || `Chat request failed with status ${response.status}.`);
  }

  const contentType = response.headers.get("Content-Type") ?? "";
  const result = contentType.includes("application/json")
    ? ((await response.json()) as SendLibreChatMessageResult)
    : parseLibreChatStream(await response.text());

  return {
    text: result.text || "I received your message, but LibreChat did not return text.",
    conversationId: result.conversationId ?? conversationId,
    parentMessageId: result.parentMessageId ?? parentMessageId,
  };
};

export const loginToLibreChat = async (
  email: string,
  password: string,
): Promise<LibreChatLoginResult> => {
  const response = await fetch("/api/librechat/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, password }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.message ?? `LibreChat login failed with status ${response.status}.`);
  }

  const result = (await response.json()) as LibreChatLoginResult;

  if (!result.token) {
    throw new Error("LibreChat login did not return a token.");
  }

  return result;
};

export const registerLibreChatUser = async ({
  name,
  username,
  email,
  password,
}: RegisterLibreChatUserParams): Promise<LibreChatLoginResult> => {
  const response = await fetch("/api/librechat/register", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name,
      username,
      email,
      password,
      confirm_password: password,
    }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.message ?? `LibreChat registration failed with status ${response.status}.`);
  }

  const result = (await response.json()) as LibreChatLoginResult;

  if (!result.token) {
    throw new Error(result.message ?? "LibreChat registration succeeded, but login is not available yet.");
  }

  return result;
};

export const speechToTextLibreChat = async (
  audio: Blob,
  token?: string,
): Promise<LibreChatSpeechToTextResult> => {
  const formData = new FormData();
  const headers: HeadersInit = {};

  formData.append("audio", audio, "audio.wav");

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch("/api/librechat/speech-to-text", {
    method: "POST",
    headers,
    body: formData,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.message ?? `LibreChat speech-to-text failed with status ${response.status}.`);
  }

  const result = (await response.json()) as Partial<LibreChatSpeechToTextResult>;

  return {
    text: result.text ?? "",
  };
};

export const getStoredLibreChatToken = () =>
  window.localStorage.getItem(LIBRECHAT_TOKEN_STORAGE_KEY) ?? "";

export const storeLibreChatToken = (token: string) => {
  window.localStorage.setItem(LIBRECHAT_TOKEN_STORAGE_KEY, token);
  window.dispatchEvent(new Event(LIBRECHAT_SESSION_EVENT));
};

export const getStoredLibreChatUser = (): LibreChatUser | null => {
  const storedUser = window.localStorage.getItem(LIBRECHAT_USER_STORAGE_KEY);

  if (!storedUser) {
    return null;
  }

  try {
    return JSON.parse(storedUser) as LibreChatUser;
  } catch {
    return null;
  }
};

export const storeLibreChatUser = (user: LibreChatUser) => {
  window.localStorage.setItem(LIBRECHAT_USER_STORAGE_KEY, JSON.stringify(user));
  window.dispatchEvent(new Event(LIBRECHAT_SESSION_EVENT));
};

export const clearStoredLibreChatToken = () => {
  window.localStorage.removeItem(LIBRECHAT_TOKEN_STORAGE_KEY);
  window.localStorage.removeItem(LIBRECHAT_USER_STORAGE_KEY);
  window.dispatchEvent(new Event(LIBRECHAT_SESSION_EVENT));
};

export { LIBRECHAT_SESSION_EVENT, LIBRECHAT_TOKEN_STORAGE_KEY, NO_PARENT_MESSAGE_ID };
export type { LibreChatMessage, LibreChatUser };
