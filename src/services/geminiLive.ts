import { 
  GoogleGenAI, 
  LiveServerMessage, 
  Modality, 
  Type, 
  FunctionDeclaration,
  ThinkingLevel
} from "@google/genai";
import { addDoc, collection, Timestamp } from "firebase/firestore";
import { db, auth } from "../firebase";

// --- Function Declarations ---

export const addTaskFunction: FunctionDeclaration = {
  name: "addTask",
  description: "Adiciona uma nova tarefa ou item de rotina para o usuário.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: "O título ou descrição da tarefa." },
      priority: { type: Type.STRING, enum: ["low", "medium", "high"], description: "A prioridade da tarefa." },
      dueDate: { type: Type.STRING, description: "A data de vencimento da tarefa (formato ISO 8601)." }
    },
    required: ["title", "priority"]
  }
};

export const addFinanceFunction: FunctionDeclaration = {
  name: "addFinanceRecord",
  description: "Registra uma nova transação financeira (receita ou despesa).",
  parameters: {
    type: Type.OBJECT,
    properties: {
      type: { type: Type.STRING, enum: ["income", "expense"], description: "O tipo da transação: 'income' para receita ou 'expense' para despesa." },
      amount: { type: Type.NUMBER, description: "O valor monetário da transação." },
      category: { type: Type.STRING, description: "A categoria da transação (ex: Alimentação, Salário, Lazer)." },
      description: { type: Type.STRING, description: "Uma breve descrição opcional da transação." }
    },
    required: ["type", "amount", "category"]
  }
};

// --- Audio Utilities ---

export function pcmToFloat32(pcmData: Int16Array): Float32Array {
  const float32 = new Float32Array(pcmData.length);
  for (let i = 0; i < pcmData.length; i++) {
    float32[i] = pcmData[i] / 32768;
  }
  return float32;
}

export function float32ToPcm(float32: Float32Array): Int16Array {
  const pcm = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    pcm[i] = Math.max(-1, Math.min(1, float32[i])) * 32767;
  }
  return pcm;
}

// --- Live Session Service ---

export class GeminiLiveService {
  private ai: GoogleGenAI;
  private session: any = null;
  private audioContext: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private audioQueue: Float32Array[] = [];
  private isPlaying = false;

  constructor() {
    this.ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }

  async connect(callbacks: {
    onTranscription?: (text: string, isUser: boolean) => void;
    onStatusChange?: (status: string) => void;
    onProcessing?: (isProcessing: boolean) => void;
    onError?: (error: any) => void;
    onClose?: () => void;
  }) {
    try {
      this.session = await this.ai.live.connect({
        model: "gemini-3.1-flash-live-preview",
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Zephyr" } },
          },
          systemInstruction: "Você é Aura, uma assistente pessoal inteligente e elegante. Você ajuda o usuário a organizar sua rotina e finanças. Seja concisa, prestativa e use um tom premium. Se o usuário pedir para anotar algo, use as ferramentas disponíveis.",
          tools: [{ functionDeclarations: [addTaskFunction, addFinanceFunction] }],
        },
        callbacks: {
          onopen: () => {
            callbacks.onStatusChange?.("Conectado");
            this.startMic();
          },
          onmessage: async (message: LiveServerMessage) => {
            // Handle Audio
            const base64Audio = message.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
            if (base64Audio) {
              callbacks.onProcessing?.(false);
              this.queueAudio(base64Audio);
            }

            // Handle Transcription
            const transcription = message.serverContent?.modelTurn?.parts?.[0]?.text;
            if (transcription) {
              callbacks.onTranscription?.(transcription, false);
            }

            // Handle Interruption
            if (message.serverContent?.interrupted) {
              this.stopPlayback();
            }

            // Handle Tool Calls
            const toolCalls = message.toolCall?.functionCalls;
            if (toolCalls) {
              callbacks.onProcessing?.(true);
              for (const call of toolCalls) {
                const result = await this.handleFunctionCall(call);
                this.session.sendToolResponse({
                  functionResponses: [{
                    name: call.name,
                    response: { result },
                    id: call.id
                  }]
                });
              }
              callbacks.onProcessing?.(false);
            }
          },
          onerror: (err) => {
            console.error("Live API Error:", err);
            callbacks.onError?.(err);
          },
          onclose: () => {
            this.stopMic();
            callbacks.onClose?.();
          }
        }
      });
    } catch (err) {
      console.error("Failed to connect to Gemini Live:", err);
      throw err;
    }
  }

  private async handleFunctionCall(call: any) {
    const { name, args } = call;
    const userId = auth.currentUser?.uid;
    if (!userId) return "Usuário não autenticado.";

    try {
      if (name === "addTask") {
        await addDoc(collection(db, "tasks"), {
          userId,
          title: args.title,
          priority: args.priority || "medium",
          status: "pending",
          dueDate: args.dueDate || new Date().toISOString(),
          createdAt: new Date().toISOString()
        });
        return `Tarefa '${args.title}' adicionada com sucesso.`;
      }

      if (name === "addFinanceRecord") {
        await addDoc(collection(db, "finances"), {
          userId,
          type: args.type,
          amount: args.amount,
          category: args.category,
          description: args.description || "",
          date: new Date().toISOString()
        });
        return `Registro financeiro de R$ ${args.amount} em '${args.category}' adicionado.`;
      }
    } catch (err) {
      console.error(`Error executing ${name}:`, err);
      return `Erro ao executar ${name}.`;
    }
    return "Função não encontrada.";
  }

  private async startMic() {
    this.audioContext = new AudioContext({ sampleRate: 16000 });
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.source = this.audioContext.createMediaStreamSource(this.stream);
    this.processor = this.audioContext.createScriptProcessor(4096, 1, 1);

    this.processor.onaudioprocess = (e) => {
      const inputData = e.inputBuffer.getChannelData(0);
      const pcmData = float32ToPcm(inputData);
      const base64Data = btoa(String.fromCharCode(...new Uint8Array(pcmData.buffer)));
      
      if (this.session) {
        this.session.sendRealtimeInput({
          audio: { data: base64Data, mimeType: 'audio/pcm;rate=16000' }
        });
      }
    };

    this.source.connect(this.processor);
    this.processor.connect(this.audioContext.destination);
  }

  private stopMic() {
    this.stream?.getTracks().forEach(track => track.stop());
    this.processor?.disconnect();
    this.source?.disconnect();
    this.audioContext?.close();
  }

  private queueAudio(base64: string) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const pcm = new Int16Array(bytes.buffer);
    this.audioQueue.push(pcmToFloat32(pcm));
    if (!this.isPlaying) this.playNext();
  }

  private async playNext() {
    if (this.audioQueue.length === 0) {
      this.isPlaying = false;
      return;
    }

    this.isPlaying = true;
    const data = this.audioQueue.shift()!;
    const buffer = this.audioContext!.createBuffer(1, data.length, 24000); // Gemini output is 24kHz
    buffer.getChannelData(0).set(data);
    
    const source = this.audioContext!.createBufferSource();
    source.buffer = buffer;
    source.connect(this.audioContext!.destination);
    source.onended = () => this.playNext();
    source.start();
  }

  private stopPlayback() {
    this.audioQueue = [];
    // In a real app, we'd need to track the current source to stop it
  }

  disconnect() {
    if (this.session) {
      this.session.close();
      this.session = null;
    }
    this.stopMic();
  }
}
