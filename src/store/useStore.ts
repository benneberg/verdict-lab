import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type TiebreakerStrategy = 'keep_tie' | 'weighted_rubric' | 'escalate_pro';

interface UserProfile {
  id: string;
  email: string;
  photoURL?: string;
  displayName?: string;
  isGuest?: boolean;
}

interface AppState {
  user: UserProfile | null;
  setUser: (user: UserProfile | null) => void;
  isInitializing: boolean;
  setInitializing: (val: boolean) => void;
  mockMode: boolean;
  toggleMockMode: () => void;
  setMockMode: (val: boolean) => void;
  tiebreakerStrategy: TiebreakerStrategy;
  setTiebreakerStrategy: (strategy: TiebreakerStrategy) => void;
}

export const useStore = create<AppState>()(
  persist(
    (set) => ({
      user: null,
      setUser: (user) => set({ user }),
      isInitializing: true,
      setInitializing: (val) => set({ isInitializing: val }),
      mockMode: false,
      toggleMockMode: () => set((state) => ({ mockMode: !state.mockMode })),
      setMockMode: (val) => set({ mockMode: val }),
      tiebreakerStrategy: 'keep_tie',
      setTiebreakerStrategy: (tiebreakerStrategy) => set({ tiebreakerStrategy }),
    }),
    {
      name: 'verdict-lab-storage',
      // Persist UI preferences safely while excluding sensitive auth objects
      partialize: (state) => ({
        mockMode: state.mockMode,
        tiebreakerStrategy: state.tiebreakerStrategy,
      }),
    }
  )
);
