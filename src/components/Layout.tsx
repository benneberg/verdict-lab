import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Beaker, FlaskConical, History as HistoryIcon, User, LogOut, TestTubeDiagonal, Globe, Menu, X, Trophy, Info, Sparkles, Cpu } from 'lucide-react';
import { cn } from '../lib/utils';
import { auth } from '../lib/firebase';
import { signOut } from 'firebase/auth';
import { motion, AnimatePresence } from 'motion/react';
import { supabase } from '../lib/realtime';

import { useStore } from '../store/useStore';
import { OnboardingTour } from './OnboardingTour';

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [showTour, setShowTour] = React.useState(() => {
    return localStorage.getItem('verdict_lab_tour_completed') !== 'true';
  });
  const location = useLocation();
  const navigate = useNavigate();
  const { setUser, mockMode, tiebreakerStrategy } = useStore();

  const navItems = [
    { label: 'Arena', path: '/', icon: Beaker },
    { label: 'Test Lab', path: '/lab', icon: FlaskConical },
    { label: 'Registry', path: '/registry', icon: Globe },
    { label: 'Benchmarks', path: '/benchmarks', icon: Trophy },
    { label: 'History', path: '/history', icon: HistoryIcon },
    { label: 'Settings', path: '/profile', icon: User },
    { label: 'Guide & FAQ', path: '/about', icon: Info },
  ];

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch (_) {}
    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch (_) {}
    }
    setUser(null);
    navigate('/login');
  };

  const tiebreakerLabel =
    tiebreakerStrategy === 'weighted_rubric'
      ? 'Rubric Tiebreaker'
      : tiebreakerStrategy === 'escalate_pro'
      ? 'Pro Judge Escalation'
      : 'Strict Consensus';

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden font-sans text-slate-900">
      {/* Mobile Backdrop */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsOpen(false)}
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] z-40 lg:hidden"
          />
        )}
      </AnimatePresence>

      {/* Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 w-64 border-r border-slate-200 bg-white flex flex-col z-50 lg:relative transition-transform duration-200 ease-out',
          isOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        )}
      >
        <div className="p-6 border-b border-slate-100 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center text-white">
              <TestTubeDiagonal size={18} />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900">Verdict Lab</span>
          </Link>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden p-2 text-slate-400 hover:text-slate-900 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <nav className="flex-1 px-4 py-6 flex flex-col gap-1 overflow-y-auto">
          <div className="px-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-3">
            Workspace
          </div>
          {navItems.map((item) => {
            const isActive = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                onClick={() => setIsOpen(false)}
                className={cn(
                  'flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0',
                  isActive
                    ? 'bg-indigo-50 text-indigo-700 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                )}
              >
                <item.icon size={16} className={cn(isActive ? 'text-indigo-600' : 'text-slate-400')} />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 space-y-2">
          <button
            type="button"
            onClick={() => {
              setShowTour(true);
              setIsOpen(false);
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles size={16} className="text-indigo-600" />
            Quick Tour
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-slate-500 hover:bg-red-50 hover:text-red-600 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut size={16} />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden">
        <header className="h-14 border-b border-slate-200 bg-white flex items-center justify-between px-4 lg:px-8 z-10 gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setIsOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-500 hover:text-slate-900 focus:outline-none"
            >
              <Menu size={20} />
            </button>
            <div className="text-xs font-medium text-slate-500 flex items-center gap-2 whitespace-nowrap truncate">
              <span className="text-slate-900 font-semibold">
                {navItems.find((i) => i.path === location.pathname)?.label || 'Workspace'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{tiebreakerLabel}</span>
              {mockMode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                    <Cpu size={12} /> Offline Simulation
                  </span>
                </>
              )}
            </div>
          </div>
          <Link
            to="/profile"
            className="text-xs font-medium text-slate-600 hover:text-indigo-600 transition-colors whitespace-nowrap shrink-0"
          >
            Preferences
          </Link>
        </header>

        <div className="flex-1 overflow-y-auto p-4 lg:p-8 relative">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="max-w-6xl mx-auto relative z-0"
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      <OnboardingTour isOpen={showTour} onClose={() => setShowTour(false)} />
    </div>
  );
}
