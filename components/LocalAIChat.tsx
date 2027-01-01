"use client";

import { useState, type FormEvent } from "react";
import { Bot, Loader2, Send } from "lucide-react";
import { putRecord } from "@/lib/storage/db";

type ChatMessage = { id: string; role: "assistant" | "user"; content: string };
type GeneratedFlow = {
  mode: "workflow";
  reply: string;
  intent: string;
  title: string;
  category: "Finance" | "Logistics" | "Sales" | "Support" | "Operations";
  steps: { trigger: string; reader: string; checks: string; action: string };
  goodSample: Record<string, unknown>;
  badSample: Record<string, unknown>;
};
type Props = {
  currentIntent: string;
  messages: ChatMessage[];
  onMessagesChange: (messages: ChatMessage[]) => void;
  onApplyIntent: (intent: string) => void;
  onApplyFlow: (flow: GeneratedFlow) => void;
  draftId: string | null;
};
function makeId() { return crypto.randomUUID(); }

export default function LocalAIChat({ currentIntent, messages, onMessagesChange, onApplyIntent, onApplyFlow, draftId }: Props) {
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState("");
  const [warning, setWarning] = useState("");
  const [status, setStatus] = useState("Ready");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const userText = input.trim();
    if (!userText || sending) return;
    const userMessage: ChatMessage = { id: makeId(), role: "user", content: userText };
    const pendingMessages = [...messages, userMessage];
    onMessagesChange(pendingMessages);
    setInput("");
    setSending(true);
    setWarning("");
    setStatus("Building");
    try {
      const userApiKey = window.localStorage.getItem("lenvik-user-api-key") || "";
      const userApiProvider = window.localStorage.getItem("lenvik-user-api-provider") === "gemini" ? "gemini" : "groq";
      const userApiModel = window.localStorage.getItem("lenvik-user-api-model") || "";
      const response = await fetch("/api/build-flow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          message: userText,
          currentIntent,
          messages: pendingMessages.slice(-8),
          userApiKey,
          userApiProvider,
          userApiModel
        })
      });
      const result = await response.json() as {
        mode?: string; reply?: string; error?: string; intent?: string;
        title?: string; category?: GeneratedFlow["category"]; steps?: GeneratedFlow["steps"];
        goodSample?: Record<string, unknown>; badSample?: Record<string, unknown>;
      };
      if (!response.ok) throw new Error(result.error || "The workflow service returned an error.");
      const reply = result.reply || "I have processed that request.";
      if (result.mode === "workflow" && result.steps && result.goodSample && result.badSample) {
        onApplyFlow({
          mode: "workflow",
          reply,
          intent: result.intent || userText,
          title: result.title || "Operations Data Check",
          category: result.category || "Operations",
          steps: result.steps,
          goodSample: result.goodSample,
          badSample: result.badSample
        });
      } else {
        onApplyIntent(currentIntent);
      }
      const assistantMessage: ChatMessage = { id: makeId(), role: "assistant", content: reply };
      const nextMessages = [...pendingMessages, assistantMessage];
      onMessagesChange(nextMessages);
      if (draftId) {
        try {
          await putRecord("builderDrafts", { id: draftId, prompt: result.intent || currentIntent, createdAt: Date.now(), messages: nextMessages });
        } catch {
          setWarning("The reply is ready, but this chat could not be saved in the current browser.");
        }
      }
      setStatus(result.mode === "workflow" ? "Workflow ready" : "Chat reply");
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setWarning(detail);
      setStatus("Needs attention");
      onMessagesChange([...pendingMessages, { id: makeId(), role: "assistant", content: "I could not build that workflow. " + detail }]);
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="local-ai-chat" aria-label="Lenvik workflow chat">
      <div className="local-ai-head">
        <div>
          <strong><Bot size={16} style={{ display: "inline", verticalAlign: "middle", marginRight: 7 }}/> Talk to Lenvik</strong>
          <p>Describe a task or ask for a change. Lenvik builds four editable steps and sample records.</p>
        </div>
        <span className="local-ai-status">{status}</span>
      </div>
      <div className="local-ai-messages" aria-live="polite">
        {messages.map(item => <div key={item.id} className={"local-ai-message " + item.role}><span>{item.role === "user" ? "YOU" : "LENVIK"}</span><p>{item.content}</p></div>)}
        {sending && <div className="local-ai-message assistant"><span>LENVIK</span><p>Building the workflow and sample records...</p></div>}
      </div>
      <form className="local-ai-form" onSubmit={submit}>
        <input value={input} onChange={event => setInput(event.target.value)} placeholder="Tell Lenvik what to build or change..." aria-label="Message Lenvik" disabled={sending}/>
        <button className="local-ai-send" type="submit" disabled={!input.trim() || sending}>{sending ? <Loader2 className="spin" size={14}/> : <Send size={14}/>} Send</button>
      </form>
      <p className="local-ai-disclosure">Requests use the server route. Lenvik uses its Groq server key when available, your saved Groq or Gemini key when selected, or a local rules-based builder when no key is set.</p>
      {warning && <p className="local-ai-warning" role="alert">{warning}</p>}
    </section>
  );
}
