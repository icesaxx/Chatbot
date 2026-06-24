import { useEffect, useRef, useState } from "react";
import {
  FiChevronDown,
  FiLock,
  FiLogOut,
  FiMic,
  FiMicOff,
  FiMessageCircle,
  FiMinimize2,
  FiSend,
  FiUser,
  FiZap,
} from "react-icons/fi";
import {
  clearStoredLibreChatToken,
  createWelcomeMessages,
  getStoredLibreChatToken,
  getStoredLibreChatUser,
  loginToLibreChat,
  NO_PARENT_MESSAGE_ID,
  registerLibreChatUser,
  sendLibreChatMessage,
  speechToTextLibreChat,
  storeLibreChatToken,
  storeLibreChatUser,
  type LibreChatMessage,
  type LibreChatUser,
} from "../services/libreChatApi";
import { getLibreChatDisplayName, getLibreChatInitial } from "../hooks/useLibreChatSession";

const AUTO_SEND_TRANSCRIPT_SECONDS = 1;
const SILENCE_STOP_THRESHOLD_MS = 3000;
const TARGET_SAMPLE_RATE = 16000;
const VOICE_DECIBEL_THRESHOLD = -45;
const WAV_MIME_TYPE = "audio/wav";

type AuthMode = "login" | "register";

type BrowserAudioWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

type WavRecorderState = {
  context: AudioContext;
  source: MediaStreamAudioSourceNode;
  processor: ScriptProcessorNode;
  silentGain: GainNode;
  samples: Float32Array[];
  inputSampleRate: number;
  recording: boolean;
};

const getAudioContextCtor = () =>
  window.AudioContext || (window as BrowserAudioWindow).webkitAudioContext;

const mergeAudioBuffers = (buffers: Float32Array[]) => {
  const totalLength = buffers.reduce((total, buffer) => total + buffer.length, 0);
  const result = new Float32Array(totalLength);
  let offset = 0;

  for (const buffer of buffers) {
    result.set(buffer, offset);
    offset += buffer.length;
  }

  return result;
};

const downsampleBuffer = (
  buffer: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number,
) => {
  if (outputSampleRate === inputSampleRate) {
    return buffer;
  }

  if (outputSampleRate > inputSampleRate) {
    return buffer;
  }

  const sampleRateRatio = inputSampleRate / outputSampleRate;
  const newLength = Math.round(buffer.length / sampleRateRatio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * sampleRateRatio);
    let accumulator = 0;
    let count = 0;

    for (let index = offsetBuffer; index < nextOffsetBuffer && index < buffer.length; index += 1) {
      accumulator += buffer[index];
      count += 1;
    }

    result[offsetResult] = count > 0 ? accumulator / count : 0;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }

  return result;
};

const writeString = (view: DataView, offset: number, value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
};

const encodeWav = (samples: Float32Array, sampleRate: number) => {
  const bytesPerSample = 2;
  const blockAlign = bytesPerSample;
  const buffer = new ArrayBuffer(44 + samples.length * bytesPerSample);
  const view = new DataView(buffer);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + samples.length * bytesPerSample, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, samples.length * bytesPerSample, true);

  let offset = 44;

  for (let index = 0; index < samples.length; index += 1, offset += 2) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }

  return buffer;
};

const createWavBlob = (buffers: Float32Array[], inputSampleRate: number) => {
  const merged = mergeAudioBuffers(buffers);
  const samples = downsampleBuffer(merged, inputSampleRate, TARGET_SAMPLE_RATE);
  const wavBuffer = encodeWav(samples, TARGET_SAMPLE_RATE);

  return new Blob([wavBuffer], { type: WAV_MIME_TYPE });
};

const formatAssistantText = (text: string) => {
  const paragraphs = text
    .split(/\n{2,}/)
    .flatMap((paragraph) => {
      const trimmedParagraph = paragraph.trim();

      if (!trimmedParagraph) {
        return [];
      }

      if (trimmedParagraph.length <= 170 || trimmedParagraph.includes("\n")) {
        return [trimmedParagraph];
      }

      const sentences = trimmedParagraph.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) ?? [
        trimmedParagraph,
      ];
      const groupedSentences: string[] = [];
      let currentGroup = "";

      sentences.forEach((sentence) => {
        const nextSentence = sentence.trim();

        if (!nextSentence) {
          return;
        }

        const nextGroup = currentGroup ? `${currentGroup} ${nextSentence}` : nextSentence;

        if (nextGroup.length > 190 && currentGroup) {
          groupedSentences.push(currentGroup);
          currentGroup = nextSentence;
          return;
        }

        currentGroup = nextGroup;
      });

      if (currentGroup) {
        groupedSentences.push(currentGroup);
      }

      return groupedSentences;
    });

  return paragraphs.length > 0 ? paragraphs : [text];
};

const normalizeAssistantText = (text: string) =>
  text
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/(^|\n)\s*\*\s?/g, "$1• ")
    .replace(/^\s*[-•]\s?/gm, "• ")
    .replace(/\*/g, "")
    .trim();

const tryRenderTable = (paragraph: string, index: number) => {
  const lines = normalizeAssistantText(paragraph)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return null;
  }

  const rows = lines
    .map((line) => {
      if (!line.includes("|")) {
        return null;
      }

      const cells = line
        .split("|")
        .map((cell) => cell.trim())
        .filter((cell) => cell.length > 0);

      if (cells.length < 2) {
        return null;
      }

      return cells;
    })
    .filter((row): row is string[] => row !== null);

  if (rows.length < 2) {
    return null;
  }

  const firstColumnCount = rows[0].length;
  const isConsistentTable = rows.every((row) => row.length === firstColumnCount);

  if (!isConsistentTable || firstColumnCount < 2) {
    return null;
  }

  const header = rows[0];
  const bodyRows = rows.slice(1);

  return (
    <table key={`${paragraph}-${index}`} className="my-2 w-full border-collapse text-sm">
      <thead>
        <tr>
          {header.map((cell, cellIndex) => (
            <th
              key={`${paragraph}-${index}-header-${cellIndex}`}
              className="border border-slate-300 bg-slate-100 px-2 py-1 text-left font-semibold"
            >
              {cell}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {bodyRows.map((row, rowIndex) => (
          <tr key={`${paragraph}-${index}-row-${rowIndex}`}>
            {row.map((cell, cellIndex) => (
              <td
                key={`${paragraph}-${index}-cell-${rowIndex}-${cellIndex}`}
                className="border border-slate-300 px-2 py-1 align-top"
              >
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

const renderAssistantParagraph = (paragraph: string, index: number) => {
  const table = tryRenderTable(paragraph, index);

  if (table) {
    return table;
  }

  const lines = normalizeAssistantText(paragraph).split("\n");

  return (
    <div key={`${paragraph}-${index}`} className="block whitespace-pre-wrap">
      {lines.map((line, lineIndex) => {
        const trimmedLine = line.trim();

        if (!trimmedLine) {
          return null;
        }

        const isHeader = lineIndex === 0 && lines.length > 1 && !trimmedLine.startsWith("•");

        return (
          <div key={`${line}-${lineIndex}`} className={isHeader ? "mt-1 font-semibold" : ""}>
            {trimmedLine}
            {lineIndex < lines.length - 1 ? <br /> : null}
          </div>
        );
      })}
    </div>
  );
};

const renderMessageText = (text: string, role: LibreChatMessage["role"]) => {
  if (role === "user") {
    return <span className="whitespace-pre-wrap">{text}</span>;
  }

  return (
    <span className="block space-y-3">
      {formatAssistantText(normalizeAssistantText(text)).map((paragraph, index) =>
        renderAssistantParagraph(paragraph, index),
      )}
    </span>
  );
};

const ChatbotPopup = () => {
  const [isOpen, setIsOpen] = useState(true);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<LibreChatMessage[]>(createWelcomeMessages);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [parentMessageId, setParentMessageId] = useState(NO_PARENT_MESSAGE_ID);
  const [libreChatToken, setLibreChatToken] = useState(getStoredLibreChatToken);
  const [libreChatUser, setLibreChatUser] = useState<LibreChatUser | null>(getStoredLibreChatUser);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState("");
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [authName, setAuthName] = useState("");
  const [authUsername, setAuthUsername] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isProcessingVoice, setIsProcessingVoice] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const wavRecorderRef = useRef<WavRecorderState | null>(null);
  const silenceAnimationFrameRef = useRef<number | null>(null);
  const autoSendTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (autoSendTimeoutRef.current !== null) {
        window.clearTimeout(autoSendTimeoutRef.current);
      }

      if (silenceAnimationFrameRef.current !== null) {
        window.cancelAnimationFrame(silenceAnimationFrameRef.current);
      }

      audioStreamRef.current?.getTracks().forEach((track) => track.stop());
      wavRecorderRef.current?.processor.disconnect();
      wavRecorderRef.current?.source.disconnect();
      wavRecorderRef.current?.silentGain.disconnect();
      audioContextRef.current?.close().catch(() => null);
    };
  }, []);

  const resetConversation = () => {
    setMessages(createWelcomeMessages());
    setConversationId(null);
    setParentMessageId(NO_PARENT_MESSAGE_ID);
    setMessage("");
    setError("");
    setVoiceError("");
  };

  const cleanupVoiceRecording = () => {
    if (silenceAnimationFrameRef.current !== null) {
      window.cancelAnimationFrame(silenceAnimationFrameRef.current);
      silenceAnimationFrameRef.current = null;
    }

    if (wavRecorderRef.current) {
      wavRecorderRef.current.recording = false;
      wavRecorderRef.current.processor.disconnect();
      wavRecorderRef.current.source.disconnect();
      wavRecorderRef.current.silentGain.disconnect();
      wavRecorderRef.current = null;
    }

    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => null);
      audioContextRef.current = null;
    }
  };

  const monitorSilence = (
    audioContext: AudioContext,
    source: MediaStreamAudioSourceNode,
    stopRecording: () => void,
  ) => {
    const analyser = audioContext.createAnalyser();
    analyser.minDecibels = VOICE_DECIBEL_THRESHOLD;
    source.connect(analyser);

    const domainData = new Uint8Array(analyser.frequencyBinCount);
    let lastSoundTime = 0;

    const detectSound = () => {
      const currentTime = performance.now();

      if (lastSoundTime === 0) {
        lastSoundTime = currentTime;
      }

      analyser.getByteFrequencyData(domainData);

      if (domainData.some((value) => value > 0)) {
        lastSoundTime = currentTime;
      }

      if (currentTime - lastSoundTime > SILENCE_STOP_THRESHOLD_MS) {
        stopRecording();
        return;
      }

      silenceAnimationFrameRef.current = window.requestAnimationFrame(detectSound);
    };

    silenceAnimationFrameRef.current = window.requestAnimationFrame(detectSound);
  };

  const handleLogout = () => {
    clearStoredLibreChatToken();
    setLibreChatToken("");
    setLibreChatUser(null);
    setAuthMode("login");
    setAuthMessage("");
    resetConversation();
  };

  const handleAuthSubmit = async () => {
    if (isAuthenticating) {
      return;
    }

    if (!authEmail.trim() || !authPassword) {
      setAuthError("Email and password are required.");
      return;
    }

    if (authMode === "register" && (!authName.trim() || !authUsername.trim())) {
      setAuthError("Name and username are required.");
      return;
    }

    setAuthError("");
    setAuthMessage("");
    setIsAuthenticating(true);

    try {
      const result =
        authMode === "register"
          ? await registerLibreChatUser({
              name: authName.trim(),
              username: authUsername.trim(),
              email: authEmail.trim(),
              password: authPassword,
            })
          : await loginToLibreChat(authEmail.trim(), authPassword);

      storeLibreChatToken(result.token);
      if (result.user) {
        storeLibreChatUser(result.user);
        setLibreChatUser(result.user);
      }
      setLibreChatToken(result.token);
      setAuthPassword("");
      setAuthMode("login");
      setAuthMessage(result.message ?? `Hi ${getLibreChatDisplayName(result.user ?? null)}, you are signed in.`);
      resetConversation();
      setMessages([
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: `Hi ${getLibreChatDisplayName(result.user ?? null)}, you are signed in. Ask me anything about IRD.`,
        },
      ]);
    } catch (authRequestError) {
      setAuthError(
        authRequestError instanceof Error
          ? authRequestError.message
          : "LibreChat authentication failed.",
      );
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handleSubmit = async (textOverride?: string) => {
    const outgoingText = (textOverride ?? message).trim();

    if (!outgoingText || isSending) {
      return;
    }

    if (autoSendTimeoutRef.current !== null) {
      window.clearTimeout(autoSendTimeoutRef.current);
      autoSendTimeoutRef.current = null;
    }

    setError("");
    setMessage("");

    if (!libreChatToken) {
      setAuthMode("login");
      setAuthMessage("");
      setError("Please sign in or register before asking a question.");
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: "Please sign in or register first. After that, I can answer your IRD questions with your own account.",
        },
      ]);
      return;
    }

    setIsSending(true);

    const userMessage: LibreChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text: outgoingText,
    };

    setMessages((current) => [...current, userMessage]);

    try {
      const result = await sendLibreChatMessage({
        text: outgoingText,
        conversationId,
        parentMessageId,
        token: libreChatToken,
      });

      setConversationId(result.conversationId);
      setParentMessageId(result.parentMessageId);
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: result.text,
        },
      ]);
    } catch (requestError) {
      const errorMessage =
        requestError instanceof Error
          ? requestError.message
          : "LibreChat is not reachable right now.";

      if (errorMessage.includes("401")) {
        clearStoredLibreChatToken();
        setLibreChatToken("");
      }

      setError(errorMessage);
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: "I could not reach LibreChat yet. Please make sure LibreChat is running and authenticated.",
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const sendRecordedAudio = async (audioBlob: Blob) => {
    setIsProcessingVoice(true);
    setVoiceError("");

    try {
      const result = await speechToTextLibreChat(audioBlob, libreChatToken);
      const transcript = result.text.trim();

      if (!transcript) {
        setVoiceError("I could not hear enough audio. Please try again.");
        return;
      }

      setMessage(transcript);
      autoSendTimeoutRef.current = window.setTimeout(() => {
        handleSubmit(transcript);
        autoSendTimeoutRef.current = null;
      }, AUTO_SEND_TRANSCRIPT_SECONDS * 1000);
    } catch (voiceRequestError) {
      setVoiceError(
        voiceRequestError instanceof Error
          ? voiceRequestError.message
          : "Speech-to-text failed. Please try again.",
      );
    } finally {
      setIsProcessingVoice(false);
    }
  };

  const stopVoiceRecognition = () => {
    const recorder = wavRecorderRef.current;

    if (!recorder || !recorder.recording) {
      return;
    }

    recorder.recording = false;
    audioStreamRef.current?.getTracks().forEach((track) => track.stop());
    audioStreamRef.current = null;
    setIsListening(false);

    if (recorder.samples.length === 0) {
      cleanupVoiceRecording();
      setVoiceError("The audio was too short.");
      return;
    }

    const audioBlob = createWavBlob(recorder.samples, recorder.inputSampleRate);
    cleanupVoiceRecording();
    void sendRecordedAudio(audioBlob);
  };

  const startVoiceRecognition = async () => {
    setVoiceError("");

    if (!libreChatToken) {
      setAuthMode("login");
      setError("Please sign in or register before using voice recognition.");
      return;
    }

    if (isProcessingVoice) {
      setVoiceError("A voice request is already being processed. Please wait.");
      return;
    }

    const AudioContextCtor = getAudioContextCtor();

    if (!AudioContextCtor || !navigator.mediaDevices?.getUserMedia) {
      setVoiceError("Audio recording is not supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const audioContext = new AudioContextCtor();
      await audioContext.resume();

      const source = audioContext.createMediaStreamSource(stream);
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      const silentGain = audioContext.createGain();
      const samples: Float32Array[] = [];

      silentGain.gain.value = 0;
      audioStreamRef.current = stream;
      audioContextRef.current = audioContext;
      wavRecorderRef.current = {
        context: audioContext,
        source,
        processor,
        silentGain,
        samples,
        inputSampleRate: audioContext.sampleRate,
        recording: true,
      };

      processor.onaudioprocess = (event) => {
        if (!wavRecorderRef.current?.recording) {
          return;
        }

        samples.push(new Float32Array(event.inputBuffer.getChannelData(0)));
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioContext.destination);
      monitorSilence(audioContext, source, stopVoiceRecognition);
      setIsListening(true);
    } catch (voiceStartError) {
      cleanupVoiceRecording();
      audioStreamRef.current?.getTracks().forEach((track) => track.stop());
      audioStreamRef.current = null;
      setVoiceError(
        voiceStartError instanceof DOMException && voiceStartError.name === "NotAllowedError"
          ? "Microphone access was blocked. Please allow the microphone and try again."
          : "Microphone permission was not granted.",
      );
      setIsListening(false);
    }
  };

  const handleVoiceRecognition = () => {
    if (isListening) {
      stopVoiceRecognition();
      return;
    }

    void startVoiceRecognition();
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-3 rounded-full bg-[#173b7a] px-5 py-4 text-sm font-bold text-white shadow-2xl shadow-[#173b7a]/25 transition hover:bg-[#102d62] focus:outline-none focus:ring-2 focus:ring-[#173b7a] focus:ring-offset-4 sm:bottom-8 sm:right-8"
        onClick={() => setIsOpen(true)}
        aria-label="Open chatbot"
      >
        <FiMessageCircle className="size-5" aria-hidden="true" />
        Chat with us
      </button>
    );
  }

  return (
    <aside
      className="fixed inset-x-4 bottom-4 z-40 mx-auto max-w-md overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-2xl shadow-slate-950/20 sm:inset-x-auto sm:right-8 sm:bottom-8 sm:w-[390px]"
      aria-label="Chatbot popup"
    >
      <div className="bg-[#173b7a] px-5 py-4 text-white">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="relative grid size-11 shrink-0 place-items-center rounded-2xl bg-white/15">
              <FiMessageCircle className="size-5" aria-hidden="true" />
              <span className="absolute -right-0.5 -top-0.5 size-3 rounded-full border-2 border-[#173b7a] bg-[#ffd43b]" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold">IRD Assistant</h2>
              <p className="text-xs font-medium text-slate-300">
                {libreChatToken ? `${getLibreChatDisplayName(libreChatUser)} is signed in` : "Sign in to start IRD Chat"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {libreChatToken && (
              <button
                type="button"
                className="grid size-9 place-items-center rounded-full text-slate-300 transition hover:bg-white/10 hover:text-white"
                onClick={handleLogout}
                aria-label="Log out of LibreChat"
              >
                <FiLogOut className="size-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="grid size-9 place-items-center rounded-full text-slate-300 transition hover:bg-white/10 hover:text-white"
              onClick={() => setIsOpen(false)}
              aria-label="Minimize chatbot"
            >
              <FiMinimize2 className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <div className="max-h-[420px] space-y-4 overflow-y-auto bg-[#f5f8fd] px-5 py-5">
        {libreChatToken ? (
          <div className="rounded-3xl border border-[#c8d8ef] bg-white p-4 shadow-sm">
            <div className="flex items-center gap-3">
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[#eef5ff] text-base font-black text-[#173b7a]">
                {getLibreChatInitial(libreChatUser)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-black text-slate-950">
                  {getLibreChatDisplayName(libreChatUser)}
                </p>
                <p className="truncate text-xs font-semibold text-slate-500">
                  {libreChatUser?.email ?? "IRD Chat account"}
                </p>
              </div>
              <span className="rounded-full bg-[#fff6cf] px-3 py-1 text-xs font-bold text-[#765900]">
                Active
              </span>
            </div>
            <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-[#f5f8fd] px-3 py-3">
              <div className="flex min-w-0 items-center gap-2 text-xs font-bold text-[#173b7a]">
                <FiZap className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Connected to your IRD Chat workspace</span>
              </div>
            </div>
          </div>
        ) : (
          <div id="login" className="space-y-3">
            <div className="flex items-center gap-2 rounded-full bg-white px-3 py-2 text-xs font-bold text-[#173b7a] shadow-sm ring-1 ring-[#c8d8ef]">
              <FiZap className="size-4" aria-hidden="true" />
              Please sign in or register to ask questions
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(["login", "register"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`rounded-full px-3 py-2 text-xs font-bold transition ${
                    authMode === mode
                      ? "bg-[#173b7a] text-white"
                      : "bg-white text-slate-600 ring-1 ring-slate-200 hover:text-slate-950"
                  }`}
                  onClick={() => {
                    setAuthMode(mode);
                    setAuthError("");
                    setAuthMessage("");
                  }}
                >
                  {mode === "login" ? "Sign in" : "Register"}
                </button>
              ))}
            </div>
          </div>
        )}

        {!libreChatToken && (
          <form
            className="space-y-3 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200"
            onSubmit={(event) => {
              event.preventDefault();
              handleAuthSubmit();
            }}
          >
            {authMode === "register" && (
              <>
                <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-3 py-2 focus-within:border-[#173b7a]">
                  <FiUser className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                  <input
                    type="text"
                    value={authName}
                    onChange={(event) => setAuthName(event.target.value)}
                    placeholder="Display name"
                    className="min-w-0 flex-1 bg-transparent text-sm font-medium outline-none"
                  />
                </label>
                <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-3 py-2 focus-within:border-[#173b7a]">
                  <FiUser className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                  <input
                    type="text"
                    value={authUsername}
                    onChange={(event) => setAuthUsername(event.target.value)}
                    placeholder="Username"
                    className="min-w-0 flex-1 bg-transparent text-sm font-medium outline-none"
                  />
                </label>
              </>
            )}

            <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-3 py-2 focus-within:border-[#173b7a]">
              <FiUser className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
              <input
                type="email"
                value={authEmail}
                onChange={(event) => setAuthEmail(event.target.value)}
                placeholder="Email"
                autoComplete="email"
                className="min-w-0 flex-1 bg-transparent text-sm font-medium outline-none"
              />
            </label>
            <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-3 py-2 focus-within:border-[#173b7a]">
              <FiLock className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
              <input
                type="password"
                value={authPassword}
                onChange={(event) => setAuthPassword(event.target.value)}
                placeholder="Password"
                autoComplete={authMode === "login" ? "current-password" : "new-password"}
                className="min-w-0 flex-1 bg-transparent text-sm font-medium outline-none"
              />
            </label>

            {authError && (
              <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                {authError}
              </p>
            )}

            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#173b7a] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#102d62] disabled:cursor-not-allowed disabled:bg-slate-300"
              disabled={isAuthenticating}
            >
              <FiLock className="size-4" aria-hidden="true" />
              {isAuthenticating
                ? "Please wait..."
                : authMode === "login"
                  ? "Sign in"
                  : "Create account"}
            </button>
          </form>
        )}

        {authMessage && (
          <p className="rounded-2xl border border-[#c8d8ef] bg-[#eef5ff] px-4 py-3 text-xs font-semibold leading-5 text-[#173b7a]">
            {authMessage}
          </p>
        )}

        {messages.map((chat) => (
          <div
            key={chat.id}
            className={`flex ${chat.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <p
              className={`max-w-[82%] rounded-3xl px-4 py-3 text-sm leading-6 ${
                chat.role === "user"
                  ? "rounded-br-lg bg-[#173b7a] text-white"
                  : "rounded-bl-lg bg-white text-slate-700 shadow-sm ring-1 ring-slate-200"
              }`}
            >
              {renderMessageText(chat.text, chat.role)}
            </p>
          </div>
        ))}

        {isSending && (
          <div className="flex justify-start">
            <p className="rounded-3xl rounded-bl-lg bg-white px-4 py-3 text-sm font-semibold text-slate-500 shadow-sm ring-1 ring-slate-200">
              Thinking...
            </p>
          </div>
        )}

        {error && (
          <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
            {error}
          </p>
        )}

      </div>

      <form
        className="border-t border-slate-200 bg-white p-4"
        onSubmit={(event) => {
          event.preventDefault();
          handleSubmit();
        }}
      >
        <label className="sr-only" htmlFor="chat-message">
          Type your message
        </label>
        <div className="flex items-center gap-2 rounded-full border border-slate-200 bg-[#f5f8fd] p-2 focus-within:border-[#173b7a] focus-within:bg-white focus-within:ring-4 focus-within:ring-[#eef5ff]">
          <input
            id="chat-message"
            type="text"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Ask anything..."
            className="min-w-0 flex-1 bg-transparent px-3 text-sm font-medium text-slate-800 outline-none placeholder:text-slate-400"
          />
          <button
            type="button"
            className={`grid size-10 shrink-0 place-items-center rounded-full transition disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 ${
              isListening
                ? "bg-[#173b7a] text-white hover:bg-[#102d62]"
                : "bg-white text-slate-600 ring-1 ring-slate-200 hover:text-[#173b7a]"
            }`}
            onClick={handleVoiceRecognition}
            disabled={isSending || isProcessingVoice}
            aria-label={isListening ? "Stop voice recording" : "Start voice recording"}
            aria-pressed={isListening}
          >
            {isListening ? (
              <FiMicOff className="size-4" aria-hidden="true" />
            ) : (
              <FiMic className="size-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="submit"
            className="grid size-10 shrink-0 place-items-center rounded-full bg-[#173b7a] text-white transition hover:bg-[#102d62] disabled:cursor-not-allowed disabled:bg-slate-300"
            disabled={!message.trim() || isSending}
            aria-label="Send message"
          >
            <FiSend className="size-4" aria-hidden="true" />
          </button>
        </div>
        {(isListening || isProcessingVoice || voiceError) && (
          <p
            className={`mt-2 px-3 text-xs font-semibold ${
              voiceError ? "text-amber-700" : "text-[#173b7a]"
            }`}
          >
            {voiceError || (isProcessingVoice ? "Processing voice..." : "Listening... speak now")}
          </p>
        )}
        <button
          type="button"
          className="mx-auto mt-3 flex items-center gap-1 text-xs font-bold text-slate-400 transition hover:text-slate-600"
          onClick={() => setIsOpen(false)}
        >
          Hide chat
          <FiChevronDown className="size-3" aria-hidden="true" />
        </button>
      </form>
    </aside>
  );
};

export default ChatbotPopup;
