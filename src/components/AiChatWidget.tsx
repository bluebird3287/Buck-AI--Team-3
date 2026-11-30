import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  X,
  Calendar,
  BookOpen,
  MessageSquare,
  AlertCircle,
  AlertTriangle,
  Clock,
  Sparkles,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Check,
  ShieldCheck,
  Info,
  Star,
  Search,
  SlidersHorizontal,
  ExternalLink,
  BellRing,
  Zap,
  Lock,
  Building2,
  CreditCard,
  CheckCircle2,
  PanelLeftOpen,
  Plus,
  Users,
  Award,
  Newspaper,
} from 'lucide-react';
import { StudentProfile, Semester, AdvisorSlot } from '../data/sampleData';
import { advisorById, describeSlot, MatchSlot, studentFromProfile, submitRequest, toAdvisorSlot, useAdvisingState } from '../lib/advising';
import { facultyPhotoUrl } from '../lib/facultyPhoto';
import { PersonPhoto } from './PersonPhoto';
import { ScheduleMatcher } from './scheduling/ScheduleMatcher';
import { HighStakesDecisionCard, HighStakesDecisionData } from './HighStakesDecisionCard';
import type { ChatAction } from '../lib/chatIntents';
import { OfficeHoursView } from './OfficeHoursView';
import type { OfficeHoursLoad } from '../lib/officeHours';
import { SeatAlertsView, WatchedCourse } from './SeatAlertsView';
import { AfterHoursAccessView } from './AfterHoursAccessView';
import { DegreeRequirementsView } from './DegreeRequirementsView';
import { StudentOrgsView } from './StudentOrgsView';
import { ScholarshipsAidView } from './ScholarshipsAidView';
import { CampusNewsletterView } from './CampusNewsletterView';
import { Curriculum, DegreeAudit, ElectiveSlot, GeOption, choiceSlotFor, geSlotFor, requiredFor } from '../lib/requirements';
import { GeAlternativesMenu } from './GeAlternativesMenu';
import { ChatText } from './ChatText';
import { MinorAuditView } from './MinorAuditView';
import { ThinkingIndicator } from './ThinkingIndicator';
import { FacultyEvaluationsView } from './FacultyEvaluationsView';
import { ChatHistorySidebar } from './ChatHistorySidebar';
import type { ChatConversation } from '../lib/chatLog';

// What happened after the 4-Year Plan tab's adjustment bar asked for a change
export interface RoadmapUpdateResult {
  ok: boolean;
  text: string;
}

// A student asking to get into a building or study space after hours (the BuckID access flow)
const ACCESS_REQUEST =
  /\b(after[- ]?hours?|buck ?id|building access|study (space|access|room)|swipe (in|access)|card access|door access|locked building|get into (the )?(building|hall|lab))\b/i;

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sourceCitation?: string;
  confidence?: 'high' | 'moderate' | 'uncertain';
  confidenceExplanation?: string;
  escalationSuggested?: boolean;
  highStakesDecision?: HighStakesDecisionData | null;
  // A button under the message that opens another tab (and opens it right away if autoOpen)
  action?: ChatAction;
  pending?: boolean; // a placeholder that will be replaced (not saved to the chat log)
  sentAt?: string; // when a saved message was sent (chat history)
}

interface AiChatWidgetProps {
  isOpen: boolean;
  onClose: () => void;
  profile: StudentProfile;
  messages: ChatMessage[];
  onSendMessage: (text: string) => Promise<void>;
  isLoading: boolean;
  conversations: ChatConversation[];
  activeConversationId: string | null;
  isConversationLoading: boolean;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => void;
  onDeleteConversation: (id: string) => void;
  roadmap: Semester[];
  onUpdateRoadmap: (promptText: string) => Promise<RoadmapUpdateResult | null>;
  onReplaceCourse?: (semesterId: string, index: number, option: GeOption) => void;
  isRoadmapUpdating: boolean;
  roadmapStage?: string;
  bookedSlot?: AdvisorSlot | null;
  watchedCourses?: WatchedCourse[];
  onWatchedCoursesChange?: React.Dispatch<React.SetStateAction<WatchedCourse[]>>;
  onConfirmBooking: (slot: AdvisorSlot, format: string, notes: string) => void;
  onUpdateDecision?: (messageId: string, updatedDecision: HighStakesDecisionData) => void;
  onBackToDashboard?: () => void;
  onNextStep?: () => void;
  initialTab?: 'chat' | 'roadmap' | 'requirements' | 'whatif' | 'rmp' | 'officeHours' | 'advisor' | 'seatAlerts' | 'studyAccess' | 'orgs' | 'aid' | 'news';
  onSimulateSeatDrop?: (course: WatchedCourse) => void;
  audit: DegreeAudit | null;
  curriculum: Curriculum | null;
  specializationIds: string[];
  onEditProfile?: () => void; // opens My classes
  officeHours?: OfficeHoursLoad | null; // instructor and TA office hours (OSU accounts only)
  onPickInstructor?: (courseCode: string, personName: string | null) => void;
  onRemoveFromSchedule?: (course: string) => void; // a class the student dropped in BuckeyeLink
}



export const AiChatWidget: React.FC<AiChatWidgetProps> = ({
  isOpen,
  onClose,
  profile,
  messages,
  onSendMessage,
  isLoading,
  conversations,
  activeConversationId,
  isConversationLoading,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
  roadmap,
  onUpdateRoadmap,
  onReplaceCourse,
  isRoadmapUpdating,
  roadmapStage,
  bookedSlot,
  watchedCourses,
  onWatchedCoursesChange,
  onConfirmBooking,
  onUpdateDecision,
  initialTab,
  onSimulateSeatDrop,
  audit,
  curriculum,
  specializationIds,
  onEditProfile,
  onRemoveFromSchedule,
  officeHours = null,
  onPickInstructor,
}) => {
  // The planned GE course whose alternatives menu is open ("<semester id>:<index>")
  const [openGe, setOpenGe] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'chat' | 'roadmap' | 'requirements' | 'whatif' | 'rmp' | 'officeHours' | 'advisor' | 'seatAlerts' | 'studyAccess' | 'orgs' | 'aid' | 'news'>(initialTab || 'chat');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);
  const [inputText, setInputText] = useState('');
  // Chat history sidebar: open by default on wide screens, tucked away on phones
  const [isHistoryOpen, setIsHistoryOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 768);
  const closeHistoryOnPhone = () => {
    if (window.innerWidth < 768) setIsHistoryOpen(false);
  };
  const [roadmapPrompt, setRoadmapPrompt] = useState('');
  // What the last adjustment did, shown above the adjustment bar
  const [roadmapResult, setRoadmapResult] = useState<RoadmapUpdateResult | null>(null);
  // Open the year the student is in now
  const [expandedYear, setExpandedYear] = useState<number>(
    () => roadmap.find((s) => s.status === 'in-progress')?.year ?? roadmap[roadmap.length - 1]?.year ?? 1,
  );

  // High Stakes Decision State & Handlers
  const [isSubmittingEscalation, setIsSubmittingEscalation] = useState<boolean>(false);
  const [localDecisions, setLocalDecisions] = useState<Record<string, HighStakesDecisionData>>({});

  // Appointment picking (shared availability with the advisor's calendar) and the
  // student's latest appointment request, so they see when the advisor decides.
  const [pickedSlot, setPickedSlot] = useState<MatchSlot | null>(null);
  const [pickedFormat, setPickedFormat] = useState<'In-Person' | 'Zoom' | 'Phone'>('In-Person');
  // What the student wants to talk about, carried over from the chat ("book an appointment about dropping ACCTMIS 2300")
  const [appointmentNote, setAppointmentNote] = useState('');
  const advisingState = useAdvisingState();
  const myEmail = studentFromProfile(profile).email;
  const myAppointment = advisingState.requests.find((r) => r.appointment && r.student.email === myEmail) ?? null;
  // The advisor's photo: from their advisor record (Fisher headshot or OPIC), else the faculty photo list; else initials
  const advisorPhoto = advisorById(advisingState, advisingState.myAdvisorId)?.photoUrl ?? facultyPhotoUrl(profile.advisorEmail);

  // Send the decision into the advisor's approval queue; BuckAI checks it first.
  const queueForAdvisor = (decision: HighStakesDecisionData) => {
    const course = decision.course ?? decision.decisionTitle.match(/[A-Z]{3,8}\s\d{4}/)?.[0];
    return submitRequest({
      category: decision.actionType,
      title: decision.decisionTitle,
      studentMessage: `I'd like to talk with my advisor before deciding: ${decision.decisionTitle}.\n\nWhat BuckAI flagged:\n${decision.consequences.map((c) => `- ${c}`).join('\n')}`,
      details:
        decision.actionType === 'drop_class'
          ? { course, credits: decision.courseCredits }
          : decision.actionType === 'add_minor'
          ? { minor: decision.decisionTitle.replace(/^Declare (the )?/, '').replace(/ on .*$/, '') }
          : undefined,
      student: studentFromProfile(profile),
    });
  };

  const updateDecision = (messageId: string, updated: HighStakesDecisionData) => {
    setLocalDecisions((prev) => ({ ...prev, [messageId]: updated }));
    onUpdateDecision?.(messageId, updated);
  };

  // "Go through with it": the student acts in BuckeyeLink themselves; the card shows them how
  const handleProceed = (messageId: string, decision: HighStakesDecisionData) => updateDecision(messageId, { ...decision, status: 'proceeding' });
  const handleCancelDecision = (messageId: string, decision: HighStakesDecisionData) => updateDecision(messageId, { ...decision, status: 'cancelled' });
  const handleRemoveFromSchedule = (messageId: string, decision: HighStakesDecisionData) => {
    if (!decision.course || !onRemoveFromSchedule) return;
    onRemoveFromSchedule(decision.course);
    updateDecision(messageId, { ...decision, removedFromSchedule: true });
  };

  // Opens Advisor Scheduling with what the student wants to talk about filled in
  // The Student Organizations search a chat button opens (e.g. "consulting" from "any consulting clubs?")
  const [orgQuery, setOrgQuery] = useState('');

  const openAdvisorWith = (note?: string) => {
    if (note) setAppointmentNote(note);
    setActiveTab('advisor');
  };

  // A reply's button: a panel tab, or My classes
  const runAction = (action: ChatAction) => {
    if (action.tab === 'profile') onEditProfile?.();
    else if (action.tab === 'advisor') openAdvisorWith(action.note);
    else {
      if (action.tab === 'orgs') setOrgQuery(action.note ?? '');
      setActiveTab(action.tab);
    }
  };

  // "Confirm with my advisor first": the request (with BuckAI's impacts) goes to the advisor's queue, and
  // Advisor Scheduling opens with the topic filled in so the student can pick a time right away.
  const handleEscalateToAdvisor = async (messageId: string, decision: HighStakesDecisionData) => {
    setIsSubmittingEscalation(true);
    try {
      const sent = await queueForAdvisor(decision);
      updateDecision(messageId, {
        ...decision,
        status: 'escalated_to_advisor',
        ticketId: sent?.ticketId,
        advisorName: profile.advisorName || decision.advisorName,
        dispatchedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
    } catch (e) {
      console.error('Failed to send the decision to the advisor:', e);
    } finally {
      setIsSubmittingEscalation(false);
      openAdvisorWith(`Before I decide: ${decision.decisionTitle}`);
    }
  };

  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Open the tab a new message points to (e.g. the plan BuckAI just built from the chat)
  const openedActions = useRef(new Set<string>());
  useEffect(() => {
    const last = messages[messages.length - 1];
    // Never for a message reloaded from chat history (sentAt), so opening an old chat doesn't jump tabs
    if (last?.action?.autoOpen && !last.sentAt && !openedActions.current.has(last.id)) {
      openedActions.current.add(last.id);
      runAction(last.action);
    }
  }, [messages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  if (!isOpen) return null;

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || isLoading) return;
    const text = inputText;
    setInputText('');
    await onSendMessage(text);
  };

  // Plan changes started from other tabs (requirements, What-If) also report back in the plan tab
  const updateRoadmapAndReport = async (prompt: string) => {
    setRoadmapResult(null);
    setRoadmapResult(await onUpdateRoadmap(prompt));
  };

  const handleRoadmapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roadmapPrompt.trim() || isRoadmapUpdating) return;
    const prompt = roadmapPrompt;
    setRoadmapPrompt('');
    setRoadmapResult(null);
    const result = await onUpdateRoadmap(prompt);
    // Cancelled at the term picker: give the request back so it isn't lost
    if (!result) setRoadmapPrompt(prompt);
    setRoadmapResult(result);
  };

  // Request the picked time; it goes to the advisor's approval queue after BuckAI checks it.
  const handleRequestAppointment = async () => {
    if (!pickedSlot) return;
    const notes = appointmentNote.trim() || 'Meeting to review my 4-year degree plan.';
    const sent = await submitRequest({
      category: 'appointment',
      title: 'Advising appointment',
      studentMessage: notes,
      student: studentFromProfile(profile),
      appointment: { slotKey: pickedSlot.key, format: pickedFormat },
    });
    if (!sent) {
      window.alert("Your request couldn't be sent. That time may have just been taken, so please pick another time and try again.");
      return;
    }
    onConfirmBooking(toAdvisorSlot(pickedSlot), pickedFormat, notes);
    setPickedSlot(null);
    setAppointmentNote('');
  };

  // Group semesters by academic year for clean, spacious display
  const progressPct = Math.min(100, Math.round((profile.earnedCredits / profile.totalRequiredCredits) * 100));
  const YEAR_TITLES = ['Freshman', 'Sophomore', 'Junior', 'Senior'];
  const yearNumbers = [...new Set(roadmap.map((s) => s.year ?? 1))].sort((a, b) => a - b);
  const years = yearNumbers.map((n) => {
    const semesters = roadmap.filter((s) => (s.year ?? 1) === n);
    const status = semesters.every((s) => s.status === 'completed')
      ? 'Completed'
      : semesters.some((s) => s.status !== 'planned')
      ? 'In Progress'
      : 'Planned';
    return { yearNumber: n, title: `Year ${n}${YEAR_TITLES[n - 1] ? ` (${YEAR_TITLES[n - 1]})` : ''}`, status, semesters };
  });

  return (
    <div className="fixed inset-0 z-50 bg-white flex flex-col">
      {/* Full-screen Container */}
      <div className="bg-white w-full h-full flex flex-col overflow-hidden">
        
        {/* Top Header Bar matching BuckeyeLink institutional styling */}
        <div className="bl-portal-header bg-[#ba0c2f] text-white px-6 py-4 flex items-center justify-between shrink-0">
          <div>
            <div className="flex items-center space-x-2">
              <h2 className="text-lg sm:text-xl font-bold tracking-tight">BuckeyeLink Academic Advising Portal</h2>
              <span className="text-[11px] bg-white/20 text-white px-2 py-0.5 rounded font-medium">
                Prototype: sample data
              </span>
            </div>
            <p className="text-xs text-white/90 mt-0.5">
              {profile.name} ({profile.nameDotNum}) • {profile.major} • Advisor: {profile.advisorName}
            </p>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 hover:bg-white/20 rounded-lg text-white transition-colors"
            title="Close"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Cohesive Navigation Tabs */}
        <div className="bl-tabbar bg-[#2b2f36] border-b border-[#1c1f24] px-6 flex space-x-1 shrink-0 overflow-x-auto">
          <button
            onClick={() => setActiveTab('chat')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors whitespace-nowrap ${
              activeTab === 'chat'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span>Advising Assistant</span>
          </button>

          <button
            onClick={() => setActiveTab('roadmap')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors whitespace-nowrap ${
              activeTab === 'roadmap'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>4-Year Degree Plan</span>
          </button>

          <button
            onClick={() => setActiveTab('whatif')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors whitespace-nowrap ${
              activeTab === 'whatif'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>What-If Minor Audit</span>
          </button>

          <button
            onClick={() => setActiveTab('requirements')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors whitespace-nowrap ${
              activeTab === 'requirements'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Degree Requirements</span>
          </button>

          <button
            onClick={() => setActiveTab('rmp')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors whitespace-nowrap ${
              activeTab === 'rmp'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <Star className="w-4 h-4" />
            <span>Faculty Evaluations &amp; Feedback</span>
          </button>

          <button
            onClick={() => setActiveTab('orgs')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors whitespace-nowrap ${
              activeTab === 'orgs'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Student Organizations</span>
          </button>

          <button
            onClick={() => setActiveTab('news')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors whitespace-nowrap ${
              activeTab === 'news'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <Newspaper className="w-4 h-4" />
            <span>This Week at Ohio State</span>
          </button>

          <button
            onClick={() => setActiveTab('advisor')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors relative whitespace-nowrap ${
              activeTab === 'advisor'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <Calendar className="w-4 h-4" />
            <span>Advisor Scheduling</span>
            {!bookedSlot && (
              <span className="w-2 h-2 rounded-full bg-[#ba0c2f] absolute top-3 right-1" />
            )}
          </button>

          <button
            onClick={() => setActiveTab('seatAlerts')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors relative whitespace-nowrap ${
              activeTab === 'seatAlerts'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <BellRing className="w-4 h-4 text-[#ff6b81]" />
            <span>Waitlist &amp; Seat Alerts</span>
            <span className="bg-emerald-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full animate-pulse">
              1 OPEN
            </span>
          </button>

          <button
            onClick={() => setActiveTab('officeHours')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors whitespace-nowrap ${
              activeTab === 'officeHours'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>Office Hours</span>
          </button>

          <button
            onClick={() => setActiveTab('studyAccess')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors relative whitespace-nowrap ${
              activeTab === 'studyAccess'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <Building2 className="w-4 h-4 text-[#ff6b81]" />
            <span>After-Hours Study Access</span>
            <span className="bg-[#ba0c2f] text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full">
              BUCKID
            </span>
          </button>

          <button
            onClick={() => setActiveTab('aid')}
            className={`py-3 px-3.5 font-medium text-xs sm:text-sm border-b-2 flex items-center space-x-2 transition-colors whitespace-nowrap ${
              activeTab === 'aid'
                ? 'border-[#e8213f] text-white font-semibold bg-white/10'
                : 'border-transparent text-gray-300 hover:text-white hover:bg-white/5 hover:border-gray-500'
            }`}
          >
            <Award className="w-4 h-4" />
            <span>Scholarships &amp; FAFSA</span>
          </button>
        </div>

        {/* TAB 1: ADVISING CHAT */}
        {activeTab === 'chat' && (
          <div className="flex-1 flex overflow-hidden relative">
          {isHistoryOpen && (
            <ChatHistorySidebar
              conversations={conversations}
              activeConversationId={activeConversationId}
              disabled={isLoading || isRoadmapUpdating}
              onNewChat={() => {
                onNewChat();
                closeHistoryOnPhone();
              }}
              onSelect={(id) => {
                onSelectConversation(id);
                closeHistoryOnPhone();
              }}
              onRename={onRenameConversation}
              onDelete={onDeleteConversation}
              onCollapse={() => setIsHistoryOpen(false)}
            />
          )}
          <div className="flex-1 flex flex-col overflow-hidden bg-white min-w-0">
            {!isHistoryOpen && (
              <div className="px-4 py-2 border-b border-gray-200 flex items-center gap-2 shrink-0">
                <button
                  onClick={() => setIsHistoryOpen(true)}
                  className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors"
                  title="Show chat history"
                  aria-label="Show chat history"
                >
                  <PanelLeftOpen className="w-4 h-4" />
                </button>
                <span className="text-sm font-semibold text-gray-800 truncate">
                  {conversations.find((c) => c.id === activeConversationId)?.title ?? 'New chat'}
                </span>
                <button
                  onClick={onNewChat}
                  disabled={isLoading || isRoadmapUpdating}
                  className="ml-auto flex items-center gap-1 text-xs font-semibold text-[#ba0c2f] hover:bg-red-50 disabled:text-gray-400 px-2 py-1 rounded"
                >
                  <Plus className="w-3.5 h-3.5" /> New chat
                </button>
              </div>
            )}
            {/* Active Hold Alert Banner */}
            {profile.holds.length > 0 && (
            <div className="bg-red-50 border-b border-red-200 px-6 py-3 flex items-center justify-between text-xs sm:text-sm text-red-900 shrink-0">
              <div className="flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 text-[#ba0c2f] shrink-0" />
                <span>
                  <strong>Action Required:</strong> {profile.holds.join(', ')} hold needs an advising check-in.
                </span>
              </div>
              <button
                onClick={() => setActiveTab('advisor')}
                className="bg-[#ba0c2f] hover:bg-[#9d0a27] text-white px-3 py-1.5 rounded text-xs font-semibold shrink-0 transition-colors"
              >
                Clear Hold ➔
              </button>
            </div>
            )}

            {/* Chat Messages Stream */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 bg-[#f8fafc]">
              {isConversationLoading && (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-gray-500">
                  <RefreshCw className="w-4 h-4 animate-spin" /> Loading chat…
                </div>
              )}
              {messages.map((msg, idx) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div className="text-[11px] text-gray-500 mb-1 font-medium px-1">
                    {msg.role === 'user' ? `${profile.name} (You)` : 'BuckeyeLink Advising Service'}
                  </div>

                  <div
                    className={`max-w-[85%] rounded-lg p-4 text-sm leading-relaxed shadow-xs ${
                      msg.role === 'user'
                        ? 'bg-[#ba0c2f] text-white rounded-tr-none'
                        : 'bg-white text-gray-900 border border-gray-200 rounded-tl-none space-y-3'
                    }`}
                  >
                    <ChatText text={msg.text} className="text-xs sm:text-sm break-words" />
                    {msg.action && (
                      <button
                        onClick={() => runAction(msg.action!)}
                        className="mt-1 inline-flex items-center gap-1.5 bg-[#ba0c2f] hover:bg-[#9d0a27] text-white text-xs font-semibold px-3 py-1.5 rounded"
                      >
                        <BookOpen className="w-3.5 h-3.5" /> {msg.action.label}
                      </button>
                    )}

                    {/* Source & Confidence (Compact with Dropdown) */}
                    {msg.role === 'assistant' && (msg.sourceCitation || msg.confidence) && (
                      <div className="pt-2 border-t border-gray-100">
                        <details className="group cursor-pointer">
                          <summary className="flex items-center justify-between text-[11px] text-gray-500 hover:text-gray-800 select-none">
                            <span className="flex items-center space-x-1.5">
                              {msg.confidence === 'high' ? (
                                <span className="inline-flex items-center space-x-1 text-emerald-700 font-medium">
                                  <Check className="w-3 h-3 text-emerald-600" />
                                  <span>DARS Verified Rule</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center space-x-1 text-amber-700 font-medium">
                                  <AlertCircle className="w-3 h-3 text-amber-600" />
                                  <span>Advisor Review Recommended</span>
                                </span>
                              )}
                            </span>
                            <span className="flex items-center space-x-1 text-[10px] text-gray-400 group-hover:text-gray-600">
                              <span>Source Citation</span>
                              <ChevronDown className="w-3 h-3 transition-transform group-open:rotate-180" />
                            </span>
                          </summary>
                          <div className="mt-1.5 pt-1.5 border-t border-gray-100 text-[11px] text-gray-600 space-y-1 bg-gray-50/70 p-2 rounded">
                            {msg.sourceCitation && (
                              <div>
                                <strong className="text-gray-800">Source: </strong>
                                <span className="italic">{msg.sourceCitation}</span>
                              </div>
                            )}
                            {msg.confidenceExplanation && (
                              <div className="text-gray-500">{msg.confidenceExplanation}</div>
                            )}
                          </div>
                        </details>
                      </div>
                    )}

                    {/* High-Stakes Decision Serious Warning & Advisor Escalation Guardrail */}
                    {msg.role === 'assistant' && (() => {
                      const dec = localDecisions[msg.id] || msg.highStakesDecision;
                      if (!dec || !dec.isHighStakes) return null;
                      return (
                        <HighStakesDecisionCard
                          decision={dec}
                          onEscalateToAdvisor={(d) => handleEscalateToAdvisor(msg.id, d)}
                          onProceed={(d) => handleProceed(msg.id, d)}
                          onCancel={(d) => handleCancelDecision(msg.id, d)}
                          onRemoveFromSchedule={onRemoveFromSchedule ? (d) => handleRemoveFromSchedule(msg.id, d) : undefined}
                          onOpenAdvisorTab={() => openAdvisorWith(`Before I decide: ${dec.decisionTitle}`)}
                          isSubmitting={isSubmittingEscalation}
                        />
                      );
                    })()}

                    {/* Interactive BuckID Building Access Quick Link */}
                    {/* Only when the student asked about building or study access, not whenever a reply says "building" */}
                    {msg.role === 'assistant' && messages[idx - 1]?.role === 'user' && ACCESS_REQUEST.test(messages[idx - 1].text) && (
                      <div className="pt-2 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-red-50/50 p-2.5 rounded-lg border border-red-100 text-xs">
                        <div className="flex items-center space-x-2">
                          <CreditCard className="w-4 h-4 text-[#ba0c2f] shrink-0" />
                          <span className="text-[11px] text-gray-800 font-medium">
                            Request building access: Approved access encodes directly onto your <strong>BuckID</strong>.
                          </span>
                        </div>
                        <button
                          onClick={() => setActiveTab('studyAccess')}
                          className="bg-[#ba0c2f] hover:bg-[#9d0a27] text-white px-2.5 py-1 rounded text-[11px] font-bold transition-colors shrink-0 flex items-center space-x-1"
                        >
                          <span>Open Access Portal</span>
                          <span>➔</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {/* One indicator for the whole request, so the timer keeps counting from answer to plan */}
              {(isLoading || isRoadmapUpdating) && (
                <ThinkingIndicator
                  stage={isLoading ? 'Checking your record and Ohio State course rules' : roadmapStage}
                  slowNote={isRoadmapUpdating ? 'Still working. Building a full plan can take up to a minute.' : undefined}
                />
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Quick Action Suggestion Chips */}
            <div className="px-6 py-2.5 bg-gray-50 border-t border-gray-200 flex items-center space-x-2 overflow-x-auto text-xs shrink-0">
              <span className="font-semibold text-gray-500 shrink-0">Common Inquiries:</span>
              <button
                onClick={() => onSendMessage('Build my 4-year degree plan')}
                disabled={isLoading || isRoadmapUpdating || isConversationLoading}
                className="bg-white border border-gray-300 hover:border-[#ba0c2f] hover:text-[#ba0c2f] disabled:opacity-50 px-3 py-1.5 rounded whitespace-nowrap transition-colors flex items-center space-x-1 font-medium"
              >
                <BookOpen className="w-3.5 h-3.5 text-gray-500" />
                <span>Build my 4-year degree plan</span>
              </button>
              <button
                onClick={() => setActiveTab('whatif')}
                className="bg-white border border-gray-300 hover:border-[#ba0c2f] hover:text-[#ba0c2f] px-3 py-1.5 rounded whitespace-nowrap transition-colors flex items-center space-x-1 font-medium"
              >
                <Sparkles className="w-3.5 h-3.5 text-gray-500" />
                <span>I want to pick up a minor</span>
              </button>
              <button
                onClick={() => setActiveTab('studyAccess')}
                className="bg-white border border-gray-300 hover:border-[#ba0c2f] hover:text-[#ba0c2f] px-3 py-1.5 rounded whitespace-nowrap transition-colors flex items-center space-x-1 font-medium"
              >
                <Building2 className="w-3.5 h-3.5 text-gray-500" />
                <span>Request access to a building</span>
              </button>
            </div>

            {/* Prompt Input Bar */}
            <form onSubmit={handleSendChat} className="p-4 bg-white border-t border-gray-200 flex items-center space-x-3 shrink-0">
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Ask about prerequisites, holds, degree audits, or faculty..."
                disabled={isLoading || isConversationLoading}
                className="flex-1 text-xs sm:text-sm px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#ba0c2f] focus:border-transparent"
              />
              <button
                type="submit"
                disabled={!inputText.trim() || isLoading}
                className="bg-[#ba0c2f] hover:bg-[#9d0a27] disabled:bg-gray-300 text-white px-5 py-2.5 rounded-lg font-semibold text-xs sm:text-sm transition-colors flex items-center space-x-1.5 shrink-0"
              >
                <span>Send</span>
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
          </div>
        )}


        {/* TAB 2: 4-YEAR DEGREE PLAN */}
        {activeTab === 'requirements' && (
          <DegreeRequirementsView
            audit={audit}
            onAskForPlan={() => {
              setActiveTab('roadmap');
              updateRoadmapAndReport('Plan every remaining degree requirement through graduation, respecting prerequisites and balancing workload.');
            }}
          />
        )}

        {activeTab === 'roadmap' && (
          <div className="flex-1 flex flex-col overflow-hidden bg-[#f8fafc]">
            {/* Top Roadmap Summary Bar */}
            <div className="bg-white border-b border-gray-200 px-6 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-gray-900">4-Year Degree Completion Roadmap</h3>
                <p className="text-xs text-gray-600 mt-0.5">
                  {[profile.major, profile.minor && `${profile.minor} minor`].filter(Boolean).join(' • ')}
                </p>
              </div>

              <div className="flex items-center space-x-4">
                <div className="text-right">
                  <div className="text-[11px] text-gray-500 font-medium">Degree Credit Progress</div>
                  <div className="text-sm font-bold text-gray-900">{profile.earnedCredits} / {profile.totalRequiredCredits} Credits Completed ({progressPct}%)</div>
                </div>
                <div className="w-28 bg-gray-200 h-2 rounded-full overflow-hidden">
                  <div className="bg-[#ba0c2f] h-full rounded-full" style={{ width: `${progressPct}%` }} />
                </div>
              </div>
            </div>

            {/* Roadmap Semesters View */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {isRoadmapUpdating && (
                <ThinkingIndicator stage={roadmapStage} slowNote="Still working. Building a full plan can take up to a minute." />
              )}
              {years.map((yr) => {
                const isOpen = expandedYear === yr.yearNumber;

                return (
                  <div key={yr.yearNumber} className="bg-white rounded-lg border border-gray-200 shadow-2xs overflow-hidden">
                    <div
                      onClick={() => setExpandedYear(isOpen ? 0 : yr.yearNumber)}
                      className="p-4 flex items-center justify-between hover:bg-gray-50 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center space-x-3">
                        <span className="font-bold text-sm sm:text-base text-gray-900">{yr.title}</span>
                        <span
                          className={`text-xs px-2.5 py-0.5 rounded font-medium border ${
                            yr.status === 'Completed'
                              ? 'bg-gray-100 text-gray-800 border-gray-300'
                              : yr.status === 'In Progress'
                              ? 'bg-red-50 text-[#ba0c2f] border-red-200 font-semibold'
                              : 'bg-gray-50 text-gray-600 border-gray-200'
                          }`}
                        >
                          {yr.status}
                        </span>
                      </div>

                      <div className="text-gray-400">
                        {isOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                      </div>
                    </div>

                    {isOpen && (
                      <div className="p-4 border-t border-gray-200 bg-[#f8fafc] space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {yr.semesters.map((sem) => (
                            <div key={sem.id} className="bg-white p-4 rounded-lg border border-gray-200 shadow-2xs space-y-3">
                              <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                                <span className="font-bold text-sm text-gray-900">{sem.name}</span>
                                <div className="flex items-center space-x-2">
                                  <span className="text-xs text-gray-500 font-medium">
                                    {sem.totalCredits} Credits
                                  </span>
                                  <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-gray-100 text-gray-700 border border-gray-200">
                                    {sem.workloadRating} Workload
                                  </span>
                                </div>
                              </div>

                              <div className="space-y-2">
                                {sem.courses.map((course, idx) => {
                                  // Planned GE courses and major/specialization electives open a menu of every course that fills the
                                  // same requirement; required major courses are tagged instead.
                                  const planned = sem.status === 'planned' && !!onReplaceCourse;
                                  const geSlot = planned ? geSlotFor(audit, course.code, Number(course.credits) || 0) : null;
                                  // An ELECTIVE placeholder offers every major/minor elective
                                  const electiveSlot: ElectiveSlot | null =
                                    planned && course.code.toUpperCase() === 'ELECTIVE' ? { label: 'Elective', electives: true } : null;
                                  const slot = electiveSlot ?? geSlot ?? (planned ? choiceSlotFor(audit, course.code) : null);
                                  const required = planned && !slot ? requiredFor(audit, course.code) : null;
                                  const key = `${sem.id}:${idx}`;
                                  const open = !!slot && openGe === key;
                                  const body = (
                                    <>
                                      <div>
                                        <div className="font-bold text-gray-900">{course.code}</div>
                                        <div className="text-gray-600 text-[11px]">{course.name}</div>
                                        {slot && (
                                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-[#ba0c2f]">
                                            {electiveSlot ? 'Elective · Pick a major or minor elective' : geSlot ? `GE ${slot.label}` : slot.label} ·{' '}
                                            {open ? 'Close' : electiveSlot ? 'Choose' : 'See alternatives'}
                                            {open ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                          </div>
                                        )}
                                        {required && (
                                          <div className="mt-1 text-[10px] font-semibold text-gray-500">Required for {required}</div>
                                        )}
                                      </div>
                                      <div className="text-right">
                                        <div className="font-medium text-gray-700">{course.credits} cr</div>
                                        <div className="text-[10px] text-gray-500">Prereq Verified</div>
                                      </div>
                                    </>
                                  );
                                  const cardCls = 'w-full text-left p-2.5 bg-gray-50/80 rounded border border-gray-200 flex items-center justify-between text-xs';
                                  if (!slot) return <div key={idx} className={cardCls}>{body}</div>;
                                  return (
                                    <div key={idx}>
                                      <button
                                        type="button"
                                        onClick={() => setOpenGe(open ? null : key)}
                                        aria-expanded={open}
                                        className={`${cardCls} hover:border-[#ba0c2f] ${open ? 'border-[#ba0c2f]' : ''}`}
                                      >
                                        {body}
                                      </button>
                                      {open && (
                                        <GeAlternativesMenu
                                          slot={slot}
                                          audit={audit}
                                          current={course.code}
                                          term={sem.name}
                                          inPlan={roadmap.flatMap((s) => s.courses.map((c) => c.code))}
                                          onPick={(option) => {
                                            if (option.code !== course.code) onReplaceCourse!(sem.id, idx, option);
                                            setOpenGe(null);
                                          }}
                                        />
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Roadmap Adjustment Bar */}
            <div className="p-4 bg-white border-t border-gray-200 shrink-0">
              {roadmapResult && !isRoadmapUpdating && (
                <div
                  className={`mb-3 p-3 rounded-lg border text-xs whitespace-pre-line flex items-start gap-2 ${
                    roadmapResult.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  {roadmapResult.ok ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-px" />}
                  <ChatText text={roadmapResult.text} className="flex-1" />
                  <button type="button" onClick={() => setRoadmapResult(null)} aria-label="Dismiss" className="opacity-60 hover:opacity-100">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <form onSubmit={handleRoadmapSubmit} className="flex items-center space-x-3">
                <input
                  type="text"
                  value={roadmapPrompt}
                  onChange={(e) => setRoadmapPrompt(e.target.value)}
                  placeholder="Need to adjust your timeline? (e.g., 'Add Summer 2028 internship' or 'Lighten Spring 2027 to 13 credits')..."
                  disabled={isRoadmapUpdating}
                  className="flex-1 text-xs sm:text-sm px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#ba0c2f]"
                />
                <button
                  type="submit"
                  disabled={!roadmapPrompt.trim() || isRoadmapUpdating}
                  className="bg-[#ba0c2f] hover:bg-[#9d0a27] disabled:bg-gray-300 text-white px-5 py-2.5 rounded-lg font-semibold text-xs sm:text-sm transition-colors flex items-center space-x-1.5 shrink-0"
                >
                  {isRoadmapUpdating ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Rebalancing...</span>
                    </>
                  ) : (
                    <span>Recalculate Roadmap</span>
                  )}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* TAB 3: "WHAT-IF" MINOR & SPECIALIZATION SIMULATOR */}
        {activeTab === 'whatif' && (
          <MinorAuditView
            curriculum={curriculum}
            specializationIds={specializationIds}
            roadmap={roadmap}
            audit={audit}
            onAsk={(prompt) => {
              setActiveTab('chat');
              onSendMessage(prompt);
            }}
            onAddToPlan={(prompt) => {
              setActiveTab('roadmap');
              updateRoadmapAndReport(prompt);
            }}
            onDeclare={(prompt) => {
              setActiveTab('chat');
              onSendMessage(prompt);
            }}
          />
        )}

        {activeTab === 'rmp' && <FacultyEvaluationsView />}

        {activeTab === 'orgs' && <StudentOrgsView initialQuery={orgQuery} />}

        {activeTab === 'news' && <CampusNewsletterView />}

        {activeTab === 'aid' && (
          <ScholarshipsAidView
            profile={profile}
            roadmap={roadmap}
            onAsk={(q) => {
              setActiveTab('chat');
              onSendMessage(q);
            }}
          />
        )}

        {activeTab === 'officeHours' && (
          <OfficeHoursView roadmap={roadmap} picks={profile.officeHoursPicks ?? {}} onPick={(c, p) => onPickInstructor?.(c, p)} load={officeHours} />
        )}

        {/* TAB 5: ADVISOR AVAILABILITY MATCHING & HOLD CLEARANCE */}
        {activeTab === 'advisor' && (
          <div className="flex-1 overflow-y-auto p-6 bg-[#f8fafc] space-y-6">
            {/* Context Card */}
            <div className="bg-white rounded-lg border border-gray-200 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start space-x-3.5">
                <PersonPhoto name={(profile.advisorName || 'Advisor').split(',')[0]} url={advisorPhoto} size="lg" />
                <div>
                  <h3 className="font-bold text-sm sm:text-base text-gray-900">{profile.advisorName}</h3>
                  <p className="text-xs text-gray-600">{profile.advisorTitle}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{[profile.advisorOffice, profile.advisorEmail].filter(Boolean).join(' • ')}</p>
                </div>
              </div>

              {myAppointment ? (
                <div
                  role="status"
                  className={`px-4 py-2 rounded text-sm font-semibold border ${
                    myAppointment.status === 'approved' || myAppointment.status === 'scheduled'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : myAppointment.status === 'denied'
                      ? 'bg-gray-100 border-gray-300 text-gray-900'
                      : 'bg-amber-50 border-amber-300 text-amber-950'
                  }`}
                >
                  <div>
                    {myAppointment.status === 'approved'
                      ? 'Appointment approved'
                      : myAppointment.status === 'denied'
                      ? 'Appointment not approved'
                      : myAppointment.status === 'scheduled'
                      ? myAppointment.decision?.keptStudentChoice
                        ? `Appointment confirmed by ${myAppointment.decision.by || profile.advisorName}`
                        : `${myAppointment.decision?.by || profile.advisorName} scheduled a meeting with you`
                      : myAppointment.status === 'needs_info'
                      ? 'Your advisor needs more information'
                      : 'Appointment requested'}
                    : {describeSlot(myAppointment.appointment!.slotKey)}
                  </div>
                  <div className="text-xs font-normal mt-0.5">
                    {myAppointment.decision?.note ||
                      (myAppointment.status === 'ai_review'
                        ? 'BuckAI is checking your request…'
                        : `Checked by BuckAI · waiting for ${profile.advisorName} to approve.`)}
                  </div>
                </div>
              ) : (
                <div className="bg-red-50 border border-red-200 text-red-900 px-4 py-2 rounded text-xs">
                  <strong>Hold Status:</strong> {profile.holds.length ? profile.holds.join(', ') : 'None reported'}
                  <div className="text-[11px] text-red-700 mt-0.5">Select a mutually open appointment window below.</div>
                </div>
              )}
            </div>

            {/* Mutual availability matcher (same data as the advisor's calendar) */}
            <div className="bg-white rounded-lg border border-gray-200 p-5 shadow-2xs space-y-4">
              <ScheduleMatcher
                mode="student"
                studentName={profile.name}
                selectedKey={pickedSlot?.key ?? null}
                onSelect={setPickedSlot}
              />

              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold text-gray-900">Meeting format</legend>
                <div className="flex flex-wrap gap-2">
                  {(['In-Person', 'Zoom', 'Phone'] as const).map((f) => (
                    <label
                      key={f}
                      className={`cursor-pointer rounded-md border px-3 py-2 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#ba0c2f] ${
                        pickedFormat === f ? 'border-[#ba0c2f] bg-red-50 font-semibold text-[#8a0a23]' : 'border-gray-300 bg-white text-gray-800'
                      }`}
                    >
                      <input
                        type="radio"
                        name="meeting-format"
                        value={f}
                        checked={pickedFormat === f}
                        onChange={() => setPickedFormat(f)}
                        className="sr-only"
                      />
                      {f === 'In-Person' ? `In person (${profile.advisorOffice})` : f}
                    </label>
                  ))}
                </div>
              </fieldset>

              <label className="block space-y-1">
                <span className="text-sm font-semibold text-gray-900">What do you want to talk about?</span>
                <textarea
                  value={appointmentNote}
                  onChange={(e) => setAppointmentNote(e.target.value)}
                  rows={2}
                  placeholder="e.g. Whether to drop ACCTMIS 2300, or reviewing my 4-year plan"
                  className="w-full text-sm px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#ba0c2f]"
                />
                {appointmentNote && <span className="text-xs text-gray-500">Filled in from your chat with BuckAI. Your advisor sees this with the request.</span>}
              </label>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg bg-gray-50 border border-gray-200 p-4">
                <p className="text-sm text-gray-800" aria-live="polite">
                  {pickedSlot ? (
                    <>
                      <span className="font-semibold">Selected:</span> {describeSlot(pickedSlot.key)} · {pickedFormat}
                    </>
                  ) : (
                    'Choose an available time above.'
                  )}
                  <span className="block text-xs text-gray-600 mt-0.5">
                    BuckAI checks your request first, then {profile.advisorName} gives final approval.
                  </span>
                </p>
                <button
                  type="button"
                  onClick={handleRequestAppointment}
                  disabled={!pickedSlot}
                  className="bg-[#ba0c2f] hover:bg-[#9d0a27] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold px-4 py-2.5 rounded-md shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ba0c2f]"
                >
                  Request this appointment
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: INSTANT WAITLIST & SEAT DROP ALERT ENGINE */}
        {activeTab === 'seatAlerts' && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#f8fafc]">
            <SeatAlertsView
              courses={watchedCourses}
              onCoursesChange={onWatchedCoursesChange}
              onSimulateSeatDrop={(c) => {
                if (onSimulateSeatDrop) {
                  onSimulateSeatDrop(c);
                }
              }}
              onQuickEnroll={(c) => {
                setActiveTab('chat');
                onSendMessage(`Register in ${c.code} (${c.section}) - 1 seat opened in BuckeyeLink.`);
              }}
            />
          </div>
        )}

        {/* TAB 7: BUCKEYELINK AFTER-HOURS STUDY ACCESS (BUCKID ACCESS) */}
        {activeTab === 'studyAccess' && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#f8fafc]">
            <AfterHoursAccessView profile={profile} />
          </div>
        )}
      </div>
    </div>
  );
};
