import type { IncomingMessage } from "node:http";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const readJsonBody = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
};

const NO_PARENT_MESSAGE_ID = "00000000-0000-0000-0000-000000000000";

const extractLibreChatPayload = (data: unknown) => {
  if (!data || typeof data !== "object") {
    return {
      text: "",
      conversationId: null as string | null,
      parentMessageId: NO_PARENT_MESSAGE_ID,
    };
  }

  const payload = data as Record<string, unknown>;
  const message = payload.message as Record<string, unknown> | undefined;
  const choice = Array.isArray(payload.choices) ? payload.choices[0] : undefined;
  const choiceRecord = choice as Record<string, unknown> | undefined;
  const choiceMessage = choiceRecord?.message as Record<string, unknown> | undefined;
  const choiceDelta = choiceRecord?.delta as Record<string, unknown> | undefined;
  const finalMessage = payload.finalMessage as Record<string, unknown> | undefined;
  const responseMessage = payload.responseMessage as Record<string, unknown> | undefined;
  const conversation = payload.conversation as Record<string, unknown> | undefined;
  const isUserEcho =
    payload.isCreatedByUser === true ||
    message?.isCreatedByUser === true ||
    payload.role === "user" ||
    message?.role === "user";

  const text =
    (isUserEcho
      ? ""
      : finalMessage?.text ??
        finalMessage?.content ??
        payload.responseText ??
        payload.text ??
        payload.response ??
        payload.content ??
        responseMessage?.text ??
        responseMessage?.content ??
        message?.text ??
        message?.content ??
        choiceMessage?.content ??
        choiceDelta?.content) ?? "";

  return {
    text: typeof text === "string" ? text : "",
    conversationId:
      typeof conversation?.conversationId === "string"
        ? conversation.conversationId
        : typeof payload.conversationId === "string"
          ? payload.conversationId
          : typeof message?.conversationId === "string"
            ? message.conversationId
            : null,
    parentMessageId:
      typeof responseMessage?.messageId === "string"
        ? responseMessage.messageId
        : typeof message?.messageId === "string"
        ? message.messageId
        : typeof payload.messageId === "string"
          ? payload.messageId
          : NO_PARENT_MESSAGE_ID,
  };
};

const readLibreChatStream = async (response: Response) => {
  const contentType = response.headers.get("Content-Type") ?? "";

  if (contentType.includes("application/json")) {
    return extractLibreChatPayload(await response.json());
  }

  if (!response.body) {
    return {
      text: "",
      conversationId: null,
      parentMessageId: NO_PARENT_MESSAGE_ID,
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let conversationId: string | null = null;
  let parentMessageId = NO_PARENT_MESSAGE_ID;
  let streamError = "";

  const handleEvent = (rawEvent: string) => {
    const eventName = rawEvent
      .split("\n")
      .find((line) => line.startsWith("event:"))
      ?.replace(/^event:\s?/, "")
      .trim();
    const dataLines = rawEvent
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.replace(/^data:\s?/, ""));

    for (const line of dataLines) {
      if (!line || line === "[DONE]") {
        continue;
      }

      try {
        const data = JSON.parse(line);
        const errorText = data.message ?? data.error ?? data.text;

        if (eventName === "error" && typeof errorText === "string") {
          streamError = errorText;
          continue;
        }

        const nextResult = extractLibreChatPayload(data);

        if (nextResult.text) {
          text = nextResult.text;
        }

        conversationId = nextResult.conversationId ?? conversationId;
        parentMessageId =
          nextResult.parentMessageId === NO_PARENT_MESSAGE_ID
            ? parentMessageId
            : nextResult.parentMessageId;
      } catch {
        if (eventName === "error") {
          streamError = line;
        } else {
          text += line;
        }
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    events.forEach(handleEvent);

    if (done) {
      break;
    }
  }

  if (buffer) {
    handleEvent(buffer);
  }

  if (streamError) {
    throw new Error(streamError);
  }

  return { text, conversationId, parentMessageId };
};

const browserHeaders = {
  "Content-Type": "application/json",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
};

const browserMultipartHeaders = {
  "User-Agent": browserHeaders["User-Agent"],
};

const getBearerToken = (req: IncomingMessage) => {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    return "";
  }

  return authorization.slice("Bearer ".length).trim();
};

type LibreChatLoginResponse = {
  message?: string;
  token?: string;
  user?: {
    name?: string;
    username?: string;
    email?: string;
  };
};

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const libreChatBaseUrl = env.LIBRECHAT_API_BASE ?? "http://localhost:3080";
  const libreChatEndpoint = env.LIBRECHAT_ENDPOINT ?? "IRD Chat";
  const libreChatEndpointType = env.LIBRECHAT_ENDPOINT_TYPE ?? "custom";
  const libreChatModel = env.LIBRECHAT_MODEL ?? "IRD Chat Assistant Helper";
  let token = "";

  const getLibreChatToken = async () => {
    if (token) {
      return token;
    }

    if (!env.LIBRECHAT_EMAIL || !env.LIBRECHAT_PASSWORD) {
      throw new Error("Missing LIBRECHAT_EMAIL or LIBRECHAT_PASSWORD in .env.local.");
    }

    const response = await fetch(`${libreChatBaseUrl}/api/auth/login`, {
      method: "POST",
      headers: browserHeaders,
      body: JSON.stringify({
        email: env.LIBRECHAT_EMAIL,
        password: env.LIBRECHAT_PASSWORD,
      }),
    });

    if (!response.ok) {
      throw new Error(`LibreChat login failed with status ${response.status}.`);
    }

    const data = (await response.json()) as { token?: string };
    token = data.token ?? "";

    if (!token) {
      throw new Error("LibreChat login did not return a token.");
    }

    return token;
  };

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "librechat-bridge",
        configureServer(server) {
          server.middlewares.use("/api/librechat/login", async (req, res) => {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.end(JSON.stringify({ message: "Method not allowed" }));
              return;
            }

            try {
              const body = await readJsonBody(req);

              if (!body.email || !body.password) {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ message: "Email and password are required." }));
                return;
              }

              const response = await fetch(`${libreChatBaseUrl}/api/auth/login`, {
                method: "POST",
                headers: browserHeaders,
                body: JSON.stringify({
                  email: body.email,
                  password: body.password,
                }),
              });

              const result = (await response.json().catch(() => null)) as LibreChatLoginResponse | null;

              if (!response.ok) {
                res.statusCode = response.status;
                res.setHeader("Content-Type", "application/json");
                res.end(
                  JSON.stringify({
                    message: result?.message ?? `LibreChat login failed with status ${response.status}.`,
                  }),
                );
                return;
              }

              if (!result?.token) {
                res.statusCode = 502;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ message: "LibreChat login did not return a token." }));
                return;
              }

              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ token: result.token, user: result.user }));
            } catch (error) {
              const message =
                error instanceof Error ? error.message : "LibreChat login bridge failed.";

              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ message }));
            }
          });

          server.middlewares.use("/api/librechat/register", async (req, res) => {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.end(JSON.stringify({ message: "Method not allowed" }));
              return;
            }

            try {
              const body = await readJsonBody(req);

              if (!body.name || !body.username || !body.email || !body.password) {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ message: "Name, username, email, and password are required." }));
                return;
              }

              const registerResponse = await fetch(`${libreChatBaseUrl}/api/auth/register`, {
                method: "POST",
                headers: browserHeaders,
                body: JSON.stringify({
                  name: body.name,
                  username: body.username,
                  email: body.email,
                  password: body.password,
                  confirm_password: body.confirm_password ?? body.password,
                }),
              });

              const registerResult = (await registerResponse.json().catch(() => null)) as {
                message?: string;
              } | null;

              if (!registerResponse.ok) {
                res.statusCode = registerResponse.status;
                res.setHeader("Content-Type", "application/json");
                res.end(
                  JSON.stringify({
                    message:
                      registerResult?.message ??
                      `LibreChat registration failed with status ${registerResponse.status}.`,
                  }),
                );
                return;
              }

              const loginResponse = await fetch(`${libreChatBaseUrl}/api/auth/login`, {
                method: "POST",
                headers: browserHeaders,
                body: JSON.stringify({
                  email: body.email,
                  password: body.password,
                }),
              });
              const loginResult = (await loginResponse.json().catch(() => null)) as LibreChatLoginResponse | null;

              if (!loginResponse.ok || !loginResult?.token) {
                res.statusCode = 202;
                res.setHeader("Content-Type", "application/json");
                res.end(
                  JSON.stringify({
                    message:
                      registerResult?.message ??
                      "LibreChat account was created. Please sign in after verification.",
                  }),
                );
                return;
              }

              res.setHeader("Content-Type", "application/json");
              res.end(
                JSON.stringify({
                  token: loginResult.token,
                  user: loginResult.user,
                  message: registerResult?.message,
                }),
              );
            } catch (error) {
              const message =
                error instanceof Error ? error.message : "LibreChat registration bridge failed.";

              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ message }));
            }
          });

          server.middlewares.use("/api/librechat/speech-to-text", async (req, res) => {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.end(JSON.stringify({ message: "Method not allowed" }));
              return;
            }

            try {
              const authToken = getBearerToken(req) || (await getLibreChatToken());
              const response = await fetch(`${libreChatBaseUrl}/api/files/speech/stt`, {
                method: "POST",
                headers: {
                  ...browserMultipartHeaders,
                  ...(req.headers["content-type"] ? { "Content-Type": req.headers["content-type"] } : {}),
                  Authorization: `Bearer ${authToken}`,
                },
                body: req as never,
                duplex: "half",
              } as RequestInit & { duplex: "half" });

              const result = (await response.json().catch(() => null)) as { text?: string; message?: string } | null;

              if (!response.ok) {
                res.statusCode = response.status;
                res.setHeader("Content-Type", "application/json");
                res.end(
                  JSON.stringify({
                    message: result?.message ?? `LibreChat speech-to-text failed with status ${response.status}.`,
                  }),
                );
                return;
              }

              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ text: result?.text ?? "" }));
            } catch (error) {
              const message =
                error instanceof Error ? error.message : "LibreChat speech-to-text bridge failed.";

              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ message }));
            }
          });

          server.middlewares.use("/api/chat", async (req, res) => {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.end(JSON.stringify({ message: "Method not allowed" }));
              return;
            }

            try {
              const body = await readJsonBody(req);
              const authToken = getBearerToken(req) || (await getLibreChatToken());
              const response = await fetch(`${libreChatBaseUrl}/api/ask/${libreChatEndpointType}`, {
                method: "POST",
                headers: {
                  ...browserHeaders,
                  Authorization: `Bearer ${authToken}`,
                },
                body: JSON.stringify({
                  ...body,
                  endpoint: libreChatEndpoint,
                  endpointType: libreChatEndpointType,
                  model: libreChatModel,
                  key: "",
                }),
              });

              if (response.status === 401) {
                token = "";
              }

              if (!response.ok) {
                throw new Error(`LibreChat request failed with status ${response.status}.`);
              }

              const result = await readLibreChatStream(response);

              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify(result));
            } catch (error) {
              const message =
                error instanceof Error ? error.message : "LibreChat bridge failed.";

              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ message }));
            }
          });
        },
      },
    ],
    server: {
      proxy: {
        "/librechat": {
          target: libreChatBaseUrl,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/librechat/, ""),
        },
      },
    },
  };
});
