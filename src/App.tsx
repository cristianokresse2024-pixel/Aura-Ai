/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { 
  Mic, 
  LayoutDashboard, 
  CheckSquare, 
  Wallet, 
  Settings, 
  LogOut, 
  Plus, 
  TrendingUp, 
  TrendingDown,
  Calendar,
  MoreVertical,
  Search,
  Bell,
  User as UserIcon,
  X,
  Loader2
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  onAuthStateChanged, 
  User as FirebaseUser,
  signInWithPopup,
  GoogleAuthProvider,
  signOut
} from 'firebase/auth';
import { 
  collection, 
  query, 
  where, 
  onSnapshot, 
  addDoc, 
  updateDoc, 
  doc, 
  deleteDoc,
  orderBy,
  limit,
  Timestamp,
  getDocFromServer
} from 'firebase/firestore';
import { auth, db, googleProvider } from './firebase';
import { cn } from './lib/utils';
import { GeminiLiveService } from './services/geminiLive';

// --- Types ---

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

interface Task {
  id: string;
  userId: string;
  title: string;
  status: 'pending' | 'completed';
  priority: 'low' | 'medium' | 'high';
  dueDate: string;
  createdAt: string;
}

interface FinanceRecord {
  id: string;
  userId: string;
  type: 'income' | 'expense';
  amount: number;
  category: string;
  description: string;
  date: string;
}

// --- Error Handling ---

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// --- Components ---

const SidebarItem = ({ icon: Icon, label, active, onClick }: { icon: any, label: string, active?: boolean, onClick: () => void }) => (
  <button 
    onClick={onClick}
    className={cn(
      "flex items-center gap-3 w-full px-4 py-3 rounded-xl transition-all duration-200 group",
      active 
        ? "bg-blue-600/10 text-blue-400" 
        : "text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200"
    )}
  >
    <Icon size={20} className={cn("transition-transform group-hover:scale-110", active && "text-blue-400")} />
    <span className="font-medium">{label}</span>
    {active && <motion.div layoutId="active-pill" className="ml-auto w-1.5 h-1.5 rounded-full bg-blue-400" />}
  </button>
);

const Card = ({ children, className }: { children: React.ReactNode, className?: string }) => (
  <div className={cn("bg-zinc-900/50 border border-zinc-800 rounded-2xl p-6 backdrop-blur-sm", className)}>
    {children}
  </div>
);

const Badge = ({ children, variant = 'default' }: { children: React.ReactNode, variant?: 'default' | 'high' | 'medium' | 'low' | 'completed' | 'pending' }) => {
  const variants = {
    default: "bg-zinc-800 text-zinc-400",
    high: "bg-red-500/10 text-red-400",
    medium: "bg-amber-500/10 text-amber-400",
    low: "bg-blue-500/10 text-blue-400",
    completed: "bg-emerald-500/10 text-emerald-400",
    pending: "bg-zinc-800 text-zinc-400"
  };
  return (
    <span className={cn("px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider", variants[variant])}>
      {children}
    </span>
  );
};

// --- Main App ---

export default function App() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [finances, setFinances] = useState<FinanceRecord[]>([]);
  const [isListening, setIsListening] = useState(false);
  const [voiceQuery, setVoiceQuery] = useState('');
  const [liveStatus, setLiveStatus] = useState('Iniciando...');
  const [isProcessing, setIsProcessing] = useState(false);
  const liveServiceRef = useRef<GeminiLiveService | null>(null);

  // Auth Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // Firestore Data Listeners
  useEffect(() => {
    if (!user) return;

    const tasksQuery = query(
      collection(db, 'tasks'),
      where('userId', '==', user.uid),
      orderBy('createdAt', 'desc'),
      limit(10)
    );

    const unsubscribeTasks = onSnapshot(tasksQuery, (snapshot) => {
      const taskList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Task));
      setTasks(taskList);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'tasks'));

    const financesQuery = query(
      collection(db, 'finances'),
      where('userId', '==', user.uid),
      orderBy('date', 'desc'),
      limit(10)
    );

    const unsubscribeFinances = onSnapshot(financesQuery, (snapshot) => {
      const financeList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as FinanceRecord));
      setFinances(financeList);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'finances'));

    // Test connection as required
    const testConnection = async () => {
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (error) {
        if(error instanceof Error && error.message.includes('the client is offline')) {
          console.error("Please check your Firebase configuration.");
        }
      }
    };
    testConnection();

    return () => {
      unsubscribeTasks();
      unsubscribeFinances();
    };
  }, [user]);

  const handleLogin = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      console.error("Login Error:", error);
    }
  };

  const handleLogout = () => signOut(auth);

  const toggleListening = async () => {
    if (isListening) {
      liveServiceRef.current?.disconnect();
      setIsListening(false);
      return;
    }

    setIsListening(true);
    setVoiceQuery("Aguardando comando...");
    setLiveStatus("Conectando...");

    try {
      if (!liveServiceRef.current) {
        liveServiceRef.current = new GeminiLiveService();
      }

      await liveServiceRef.current.connect({
        onTranscription: (text, isUser) => {
          setVoiceQuery(text);
        },
        onStatusChange: (status) => {
          setLiveStatus(status);
        },
        onProcessing: (processing) => {
          setIsProcessing(processing);
          if (processing) setLiveStatus("Processando...");
          else setLiveStatus("Conectado");
        },
        onError: (err) => {
          console.error("Live Error:", err);
          setIsListening(false);
        },
        onClose: () => {
          setIsListening(false);
        }
      });
    } catch (err) {
      console.error("Failed to start voice assistant:", err);
      setIsListening(false);
    }
  };

  const totalBalance = finances.reduce((acc, rec) => 
    rec.type === 'income' ? acc + rec.amount : acc - rec.amount, 0
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <Loader2 className="text-blue-500 animate-spin" size={40} />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center p-6 overflow-hidden relative">
        {/* Background Glows */}
        <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-600/20 rounded-full blur-[120px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-purple-600/20 rounded-full blur-[120px]" />
        
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full text-center z-10"
        >
          <div className="w-20 h-20 bg-blue-600 rounded-3xl mx-auto mb-8 flex items-center justify-center shadow-2xl shadow-blue-600/20">
            <Mic className="text-white" size={40} />
          </div>
          <h1 className="text-4xl font-bold text-white mb-4 tracking-tight">Aura AI</h1>
          <p className="text-zinc-400 mb-10 text-lg leading-relaxed">
            Seu assistente pessoal inteligente. <br />
            Organize sua vida com o poder da voz.
          </p>
          <button 
            onClick={handleLogin}
            className="w-full bg-white text-black font-bold py-4 rounded-2xl hover:bg-zinc-200 transition-all flex items-center justify-center gap-3 shadow-xl"
          >
            <img src="https://www.google.com/favicon.ico" className="w-5 h-5" alt="Google" referrerPolicy="no-referrer" />
            Entrar com Google
          </button>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black text-zinc-200 flex">
      {/* Sidebar */}
      <aside className="w-72 border-r border-zinc-800 p-6 flex flex-col gap-8 hidden lg:flex">
        <div className="flex items-center gap-3 px-2">
          <div className="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center">
            <Mic className="text-white" size={20} />
          </div>
          <span className="text-xl font-bold text-white tracking-tight">Aura AI</span>
        </div>

        <nav className="flex-1 flex flex-col gap-2">
          <SidebarItem 
            icon={LayoutDashboard} 
            label="Dashboard" 
            active={activeTab === 'dashboard'} 
            onClick={() => setActiveTab('dashboard')} 
          />
          <SidebarItem 
            icon={CheckSquare} 
            label="Tarefas" 
            active={activeTab === 'tasks'} 
            onClick={() => setActiveTab('tasks')} 
          />
          <SidebarItem 
            icon={Wallet} 
            label="Finanças" 
            active={activeTab === 'finances'} 
            onClick={() => setActiveTab('finances')} 
          />
          <SidebarItem 
            icon={Settings} 
            label="Configurações" 
            active={activeTab === 'settings'} 
            onClick={() => setActiveTab('settings')} 
          />
        </nav>

        <div className="pt-6 border-t border-zinc-800">
          <button 
            onClick={handleLogout}
            className="flex items-center gap-3 w-full px-4 py-3 rounded-xl text-zinc-400 hover:bg-red-500/10 hover:text-red-400 transition-all"
          >
            <LogOut size={20} />
            <span className="font-medium">Sair</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto relative">
        {/* Header */}
        <header className="sticky top-0 z-20 bg-black/80 backdrop-blur-md border-bottom border-zinc-800 px-8 py-6 flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-bold text-white">Olá, {user.displayName?.split(' ')[0]}</h2>
            <p className="text-zinc-500 text-sm">Aqui está o resumo do seu dia.</p>
          </div>
          <div className="flex items-center gap-4">
            <button className="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-white transition-colors">
              <Search size={20} />
            </button>
            <button className="p-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-white transition-colors relative">
              <Bell size={20} />
              <span className="absolute top-2 right-2 w-2 h-2 bg-blue-500 rounded-full border-2 border-zinc-900" />
            </button>
            <div className="w-10 h-10 rounded-xl overflow-hidden border border-zinc-800">
              <img src={user.photoURL || ''} alt="Avatar" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
            </div>
          </div>
        </header>

        <div className="p-8 max-w-6xl mx-auto flex flex-col gap-8">
          {/* Stats Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <Card className="relative overflow-hidden group">
              <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
                <Wallet size={64} />
              </div>
              <p className="text-zinc-500 text-sm font-medium mb-1">Saldo Total</p>
              <h3 className="text-3xl font-bold text-white">R$ {totalBalance.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</h3>
              <div className="mt-4 flex items-center gap-2 text-emerald-400 text-xs font-bold">
                <TrendingUp size={14} />
                <span>+12.5% este mês</span>
              </div>
            </Card>

            <Card className="border-emerald-500/20 bg-emerald-500/5">
              <p className="text-zinc-500 text-sm font-medium mb-1">Receitas</p>
              <h3 className="text-3xl font-bold text-emerald-400">R$ {finances.filter(f => f.type === 'income').reduce((a, b) => a + b.amount, 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</h3>
              <p className="mt-4 text-zinc-500 text-xs">Últimos 30 dias</p>
            </Card>

            <Card className="border-red-500/20 bg-red-500/5">
              <p className="text-zinc-500 text-sm font-medium mb-1">Despesas</p>
              <h3 className="text-3xl font-bold text-red-400">R$ {finances.filter(f => f.type === 'expense').reduce((a, b) => a + b.amount, 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</h3>
              <p className="mt-4 text-zinc-500 text-xs">Últimos 30 dias</p>
            </Card>
          </div>

          {/* Content Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            {/* Tasks Widget */}
            <Card className="flex flex-col gap-6">
              <div className="flex items-center justify-between">
                <h4 className="text-lg font-bold text-white flex items-center gap-2">
                  <CheckSquare size={20} className="text-blue-400" />
                  Próximas Tarefas
                </h4>
                <button className="text-blue-400 text-sm font-bold hover:underline">Ver todas</button>
              </div>
              <div className="flex flex-col gap-3">
                {tasks.length > 0 ? tasks.map(task => (
                  <div key={task.id} className="flex items-center gap-4 p-4 rounded-xl bg-zinc-800/30 border border-zinc-800/50 hover:border-zinc-700 transition-all group">
                    <button className="w-6 h-6 rounded-lg border-2 border-zinc-700 flex items-center justify-center hover:border-blue-500 transition-colors">
                      {task.status === 'completed' && <div className="w-3 h-3 bg-blue-500 rounded-sm" />}
                    </button>
                    <div className="flex-1">
                      <p className={cn("font-medium", task.status === 'completed' ? "text-zinc-500 line-through" : "text-zinc-200")}>
                        {task.title}
                      </p>
                      <div className="flex items-center gap-3 mt-1">
                        <Badge variant={task.priority}>{task.priority}</Badge>
                        <span className="text-[10px] text-zinc-600 flex items-center gap-1">
                          <Calendar size={10} />
                          {new Date(task.dueDate).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                    <button className="opacity-0 group-hover:opacity-100 transition-opacity p-1 text-zinc-500 hover:text-white">
                      <MoreVertical size={16} />
                    </button>
                  </div>
                )) : (
                  <div className="py-12 text-center">
                    <p className="text-zinc-600 italic">Nenhuma tarefa pendente.</p>
                  </div>
                )}
              </div>
              <button className="w-full py-3 rounded-xl border border-dashed border-zinc-800 text-zinc-500 hover:text-zinc-300 hover:border-zinc-700 transition-all flex items-center justify-center gap-2 text-sm font-medium">
                <Plus size={16} />
                Nova Tarefa
              </button>
            </Card>

            {/* Recent Activity */}
            <Card className="flex flex-col gap-6">
              <div className="flex items-center justify-between">
                <h4 className="text-lg font-bold text-white flex items-center gap-2">
                  <Wallet size={20} className="text-purple-400" />
                  Atividade Recente
                </h4>
                <button className="text-purple-400 text-sm font-bold hover:underline">Histórico</button>
              </div>
              <div className="flex flex-col gap-3">
                {finances.length > 0 ? finances.map(record => (
                  <div key={record.id} className="flex items-center gap-4 p-4 rounded-xl bg-zinc-800/30 border border-zinc-800/50">
                    <div className={cn(
                      "w-10 h-10 rounded-xl flex items-center justify-center",
                      record.type === 'income' ? "bg-emerald-500/10 text-emerald-400" : "bg-red-500/10 text-red-400"
                    )}>
                      {record.type === 'income' ? <TrendingUp size={20} /> : <TrendingDown size={20} />}
                    </div>
                    <div className="flex-1">
                      <p className="font-medium text-zinc-200">{record.category}</p>
                      <p className="text-xs text-zinc-500">{record.description || 'Sem descrição'}</p>
                    </div>
                    <div className="text-right">
                      <p className={cn("font-bold", record.type === 'income' ? "text-emerald-400" : "text-red-400")}>
                        {record.type === 'income' ? '+' : '-'} R$ {record.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                      </p>
                      <p className="text-[10px] text-zinc-600">{new Date(record.date).toLocaleDateString()}</p>
                    </div>
                  </div>
                )) : (
                  <div className="py-12 text-center">
                    <p className="text-zinc-600 italic">Nenhum registro financeiro.</p>
                  </div>
                )}
              </div>
            </Card>
          </div>
        </div>

        {/* Voice Assistant Overlay */}
        <AnimatePresence>
          {isListening && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/90 backdrop-blur-xl flex flex-col items-center justify-center p-6"
            >
              <button 
                onClick={() => setIsListening(false)}
                className="absolute top-8 right-8 p-3 rounded-full bg-zinc-900 text-zinc-400 hover:text-white transition-colors"
              >
                <X size={24} />
              </button>

              <div className="relative mb-12">
                {/* Pulsating Rings */}
                <motion.div 
                  animate={{ scale: [1, 1.5, 1], opacity: [0.3, 0, 0.3] }}
                  transition={{ repeat: Infinity, duration: 2 }}
                  className="w-32 h-32 bg-blue-600/30 rounded-full absolute inset-0 blur-xl"
                />
                <motion.div 
                  animate={{ scale: [1, 2, 1], opacity: [0.2, 0, 0.2] }}
                  transition={{ repeat: Infinity, duration: 3, delay: 0.5 }}
                  className="w-32 h-32 bg-blue-600/20 rounded-full absolute inset-0 blur-2xl"
                />
                
                <div className="w-32 h-32 bg-blue-600 rounded-full flex items-center justify-center shadow-2xl shadow-blue-600/40 relative z-10 overflow-hidden">
                  {isProcessing ? (
                    <motion.div 
                      animate={{ rotate: 360 }}
                      transition={{ repeat: Infinity, duration: 1, ease: "linear" }}
                    >
                      <Loader2 className="text-white" size={48} />
                    </motion.div>
                  ) : (
                    <motion.div
                      animate={isListening ? { scale: [1, 1.1, 1] } : {}}
                      transition={{ repeat: Infinity, duration: 1.5 }}
                    >
                      <Mic className="text-white" size={48} />
                    </motion.div>
                  )}
                </div>
              </div>

              <motion.div 
                initial={{ y: 20, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                className="text-center max-w-lg"
              >
                <h3 className="text-3xl font-bold text-white mb-4 tracking-tight">
                  {isProcessing ? "Processando..." : "Aura AI"}
                </h3>
                <p className="text-blue-400 text-xl font-medium mb-2 min-h-[1.5em]">{voiceQuery}</p>
                <p className="text-zinc-500 text-sm mb-8 uppercase tracking-widest font-bold">{liveStatus}</p>
                
                <div className="flex gap-1.5 justify-center h-12 items-center">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => (
                    <motion.div 
                      key={i}
                      animate={{ 
                        height: isProcessing ? [10, 15, 10] : [10, Math.random() * 40 + 10, 10],
                        opacity: isProcessing ? 0.3 : 1
                      }}
                      transition={{ 
                        repeat: Infinity, 
                        duration: isProcessing ? 1 : 0.4, 
                        delay: i * 0.05 
                      }}
                      className={cn(
                        "w-1.5 rounded-full",
                        isProcessing ? "bg-zinc-600" : "bg-blue-500"
                      )}
                    />
                  ))}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Voice Button */}
        <motion.button 
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          onClick={toggleListening}
          className="fixed bottom-8 right-8 w-16 h-16 bg-blue-600 rounded-2xl flex items-center justify-center shadow-2xl shadow-blue-600/30 z-40 group"
        >
          <Mic className="text-white transition-transform group-hover:scale-110" size={28} />
          <div className="absolute -top-1 -right-1 w-4 h-4 bg-emerald-500 rounded-full border-4 border-black" />
        </motion.button>
      </main>
    </div>
  );
}
