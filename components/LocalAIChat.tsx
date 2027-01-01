"use client";

import { useRef, useState, type FormEvent } from "react";
import { Bot, Cpu, Loader2, Send, Sparkles } from "lucide-react";
import { mergePromptRefinement } from "@/lib/engine/prompt-parser";
import { putRecord } from "@/lib/storage/db";

type ChatMessage = { id: string; role: "assistant" | "user"; content: string };
type ModelChoice = "Qwen2.5-0.5B-Instruct-q4f16_1-MLC" | "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
type Engine = {
  chat: {
    completions: {
      create: (input: {
        messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
        temperature: number;
        max_tokens: number;
        stream: true;
        response_format?: { type: "json_object" };
      }) => Promise<AsyncIterable<{ choices?: Array<{ delta?: { content?: string } }> }>>;
    };
  };
};
type Props = {
  currentIntent: string;
  messages: ChatMessage[];
  onMessagesChange: (messages: ChatMessage[]) => void;
  onApplyIntent: (intent: string) => void;
  draftId: string | null;
};
const MODEL_OPTIONS: { id: ModelChoice; label: string; memory: string }[] = [
  { id: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC", label: "Light model, 0.5B", memory: "About 945 MB estimated GPU memory" },
  { id: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC", label: "Stronger model, 1.5B", memory: "About 1.6 GB estimated GPU memory" }
];
function readJson(text: string): { updatedIntent?: string; reply?: string } | null {
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try {
    const value = JSON.parse(text.slice(first, last + 1)) as Record<string, unknown>;
    return {
      updatedIntent: typeof value.updatedIntent === "string" ? value.updatedIntent : undefined,
      reply: typeof value.reply === "string" ? value.reply : undefined
    };
  } catch {
    return null;
  }
}
function makeId() { return crypto.randomUUID(); }

export default function LocalAIChat({ currentIntent, messages, onMessagesChange, onApplyIntent, draftId }: Props) {
  const [modelId, setModelId] = useState<ModelChoice>(MODEL_OPTIONS[0].id);
  const [status, setStatus] = useState("AI model not loaded");
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState("");
  const [streamingText, setStreamingText] = useState("");
  const [warning, setWarning] = useState("");
  const engineRef = useRef<Engine | null>(null);
  const loadedModelRef = useRef<ModelChoice | null>(null);

  const loadModel = async (): Promise<Engine> => {
    if (engineRef.current && loadedModelRef.current === modelId) return engineRef.current;
    if (!("gpu" in navigator)) {
      throw new Error("This browser does not support WebGPU. Use a recent Chrome or Edge browser on a device with a supported GPU.");
    }
    setLoading(true);
    setProgress(0);
    setProgressText("Starting the local AI engine...");
    setStatus("Preparing model");
    setWarning("");
    try {
      const webllm = await import("@mlc-ai/web-llm");
      const engine = await webllm.CreateMLCEngine(modelId, {
        initProgressCallback: (report: { progress: number; text: string }) => {
          const percent = Math.max(0, Math.min(100, Math.round(report.progress * 100)));
          setProgress(percent);
          setProgressText(report.text || "Downloading model files");
        }
      });
      const typed = engine as unknown as Engine;
      engineRef.current = typed;
      loadedModelRef.current = modelId;
      setStatus("Local AI ready");
      setProgress(100);
      setProgressText("Model is ready in this browser.");
      return typed;
    } catch (error) {
      setStatus("Could not load model");
      throw error;
    } finally {
      setLoading(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const userText = input.trim();
    if (!userText || sending || loading) return;
    const userMessage: ChatMessage = { id: makeId(), role: "user", content: userText };
    const pendingMessages = [...messages, userMessage];
    onMessagesChange(pendingMessages);
    setInput("");
    setSending(true);
    setStreamingText("");
    setWarning("");
    try {
      const engine = await loadModel();
      const history = pendingMessages.slice(-8).map(item => ({ role: item.role, content: item.content }));
      const systemPrompt = [
        "You are Lenvik, a careful AI automation builder for small businesses.",
        "The user describes work in everyday words. Help them build and refine one automation.",
        "Return only a valid JSON object with exactly two string fields: updatedIntent and reply.",
        "updatedIntent must be a complete, concise version of the automation request, preserving existing requirements and applying the newest request. If the user asks a general question, keep the current automation unchanged.",
        "reply must answer the user naturally in plain English and briefly explain what changed.",
        "Never claim an automation ran, a message was sent, or an external app was connected. Never invent webhook URLs, API keys, business records, or test results.",
        "Do not output code, HTML, markdown fences, or extra JSON fields. Do not tell the workflow engine to execute arbitrary code.",
        "Current automation instruction: " + currentIntent,
        "Use the conversation messages that follow to understand the newest request. The latest user message is the instruction to apply."
      ].join("\n");
      const stream = await engine.chat.completions.create({
        messages: [{ role: "system", content: systemPrompt }, ...history],
        temperature: 0.2,
        max_tokens: 320,
        stream: true,
        response_format: { type: "json_object" }
      });
      let output = "";
      for await (const chunk of stream) {
        const token = chunk.choices?.[0]?.delta?.content ?? "";
        output += token;
        setStreamingText(output);
      }
      const parsed = readJson(output);
      const updatedIntent = parsed?.updatedIntent?.trim().slice(0, 3000) || mergePromptRefinement(currentIntent, userText);
      const reply = parsed?.reply?.trim() || (output.trim() ? output.trim() : "I received your request, but the model did not return a readable answer. Please try that message again.");
      onApplyIntent(updatedIntent);
      const assistantMessage: ChatMessage = { id: makeId(), role: "assistant", content: reply };
      const nextMessages = [...pendingMessages, assistantMessage];
      onMessagesChange(nextMessages);
      if (draftId) {
        await putRecord("builderDrafts", { id: draftId, prompt: updatedIntent, createdAt: Date.now(), messages: nextMessages });
      }
      if (!parsed?.updatedIntent || !parsed.reply) {
        setWarning("The local model answered, but its workflow update was incomplete. Lenvik used its safe text rules to apply your latest instruction.");
      }
      setStreamingText("");
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setWarning(detail);
      setStatus("AI needs attention");
      const errorMessage: ChatMessage = { id: makeId(), role: "assistant", content: "I could not reach the local AI model. Your instruction was not changed. " + detail };
      onMessagesChange([...pendingMessages, errorMessage]);
    } finally {
      setSending(false);
    }
  };

  const selected = MODEL_OPTIONS.find(item => item.id === modelId) || MODEL_OPTIONS[0];
  return (
    <section className="local-ai-chat" aria-label="Lenvik local AI chat">
      <div className="local-ai-head">
        <div>
          <strong><Bot size={16} style={{ display: "inline", verticalAlign: "middle", marginRight: 7 }}/> Talk to Lenvik AI</strong>
          <p>A real language model runs on your device. No AI account, API key, or per-message fee.</p>
        </div>
        <span className="local-ai-status">{status}</span>
      </div>
      <div className="local-ai-controls">
        <select aria-label="Choose local AI model" value={modelId} onChange={event => { setModelId(event.target.value as ModelChoice); setWarning(""); }} disabled={loading || sending || Boolean(engineRef.current)}>
          {MODEL_OPTIONS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <button className="local-ai-load" type="button" onClick={() => { void loadModel().catch(error => setWarning(error instanceof Error ? error.message : String(error))); }} disabled={loading || sending || Boolean(engineRef.current && loadedModelRef.current === modelId)}>
          {loading ? <><Loader2 size={14} className="spin"/> Loading model</> : engineRef.current && loadedModelRef.current === modelId ? <><Cpu size={14}/> Model loaded</> : <><Sparkles size={14}/> Load free AI</>}
        </button>
        <span className="local-ai-disclosure">{selected.memory}</span>
      </div>
      {loading && <><div className="local-ai-progress"><span style={{ width: progress + "%" }}/></div><div className="local-ai-progress-text">{progress}% · {progressText}</div></>}
      <div className="local-ai-messages" aria-live="polite">
        {messages.map(item => <div key={item.id} className={"local-ai-message " + item.role}><span>{item.role === "user" ? "YOU" : "LENVIK AI"}</span><p>{item.content}</p></div>)}
        {streamingText && <div className="local-ai-message assistant"><span>LENVIK AI</span><p>{streamingText}</p></div>}
        {sending && !streamingText && <div className="local-ai-message assistant"><span>LENVIK AI</span><p>Preparing a reply on this device...</p></div>}
      </div>
      <form className="local-ai-form" onSubmit={submit}>
        <input value={input} onChange={event => setInput(event.target.value)} placeholder="Tell Lenvik what to build or change..." aria-label="Message Lenvik AI" disabled={sending || loading}/>
        <button className="local-ai-send" type="submit" disabled={!input.trim() || sending || loading}><Send size={14}/> Send</button>
      </form>
      <p className="local-ai-disclosure">The first model download can be large and needs internet. WebLLM caches model files in this browser when supported. After download, chat inference runs locally. Your prompts are not sent to an AI API. Business rules and approvals still run through Lenvik's separate checks.</p>
      {warning && <p className="local-ai-warning" role="alert">{warning}</p>}
    </section>
  );
}
