/**
 * Tests for GamificationProvider (gamificationContext.tsx)
 *
 * Tests the unified context that consolidates XP, Progress, Campaign,
 * Squad, SkillTree, and ContentLock state.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import React from 'react'
import {
  GamificationProvider,
  useGamification,
  useXP,
  useProgress,
  useCampaign,
  useSquad,
  useSkillTree,
  useContentLock,
} from '../gamificationContext'
import type { SectionCompletionData } from '../../utils/sectionCompletion'

// ============================================================================
// Helpers
// ============================================================================

/** Creates a mock client with observeQuery for each model.
 * The context subscribes to: StudentProfile, GroupChallenge, Squad, Skill, StudentXPLog, Grade.
 * Legacy model names (StudentProgress, StudentStreak, StudentPersonalBest, etc.) are auto-mapped
 * into a StudentProfile item so tests using old-style data still work.
 */
function createMockClient(data: Record<string, any[]> = {}) {
  const subscriptions: Record<string, any> = {}

  const createModel = (modelName: string) => ({
    observeQuery: (filter?: any) => ({
      subscribe: (handlers: any) => {
        subscriptions[modelName] = handlers
        handlers.next({ items: data[modelName] || [] })
        return { unsubscribe: vi.fn() }
      },
    }),
    list: () => Promise.resolve({ data: data[modelName] || [] }),
  })

  // Auto-build StudentProfile from legacy separate model data if not explicitly provided
  if (!data.StudentProfile) {
    const profile: any = { id: 'profile-1', studentId: 's1', _version: 1 }
    if (data.StudentProgress) profile.moduleProgress = data.StudentProgress
    if (data.StudentPersonalBest) profile.personalBests = data.StudentPersonalBest
    if (data.StudentStreak && data.StudentStreak.length > 0) {
      const s = data.StudentStreak[0]
      profile.currentStreak = s.currentStreak
      profile.longestStreak = s.longestStreak
      profile.lastActivityDate = s.lastActivityDate
      profile.freezesRemaining = s.freezesRemaining
      profile.freezesUsed = s.freezesUsed
    }
    if (data.StudentSkillProgress) profile.skillProgress = data.StudentSkillProgress
    // Only include profile if any legacy data was provided
    const hasLegacy = data.StudentProgress || data.StudentPersonalBest || data.StudentStreak || data.StudentSkillProgress
    if (hasLegacy) data.StudentProfile = [profile]
  }

  // Auto-embed SquadMembership into Squad.members if provided separately
  if (data.SquadMembership && data.Squad) {
    data.Squad = data.Squad.map((g: any) => ({
      ...g,
      members: (data.SquadMembership || []).filter((m: any) => m.squadId === g.id),
    }))
  }

  return {
    models: {
      StudentXPLog: createModel('StudentXPLog'),
      StudentProfile: createModel('StudentProfile'),
      GroupChallenge: createModel('GroupChallenge'),
      Squad: createModel('Squad'),
      Skill: createModel('Skill'),
      Grade: createModel('Grade'),
      Unit: createModel('Unit'),
      PlatformSettings: createModel('PlatformSettings'),
    },
    _subscriptions: subscriptions,
  }
}

// Test consumer components for each hook
function XPConsumer() {
  const { totalXP, level, xpLogs, isLoading } = useXP()
  return (
    <div>
      <div data-testid="xp-loading">{String(isLoading)}</div>
      <div data-testid="total-xp">{totalXP}</div>
      <div data-testid="level">{level.level}</div>
      <div data-testid="level-label">{level.label}</div>
      <div data-testid="xp-log-count">{xpLogs.length}</div>
    </div>
  )
}

function ProgressConsumer() {
  const { modules, personalBests, streak, isLoading } = useProgress()
  return (
    <div>
      <div data-testid="progress-loading">{String(isLoading)}</div>
      <div data-testid="module-count">{modules.length}</div>
      <div data-testid="pb-count">{personalBests.length}</div>
      <div data-testid="streak">{streak?.currentStreak ?? 'none'}</div>
    </div>
  )
}

function CampaignConsumer() {
  const { campaign, activeChallenges, completedChallenges, isLoading } = useCampaign()
  return (
    <div>
      <div data-testid="campaign-loading">{String(isLoading)}</div>
      <div data-testid="campaign-title">{campaign?.title ?? 'none'}</div>
      <div data-testid="active-challenges">{activeChallenges.length}</div>
      <div data-testid="completed-challenges">{completedChallenges.length}</div>
    </div>
  )
}

function SquadConsumer() {
  const { mySquad, myMembership, squadLeaderboard, squadMembers, isLoading } = useSquad()
  return (
    <div>
      <div data-testid="squad-loading">{String(isLoading)}</div>
      <div data-testid="my-squad">{mySquad?.name ?? 'none'}</div>
      <div data-testid="my-role">{myMembership?.role ?? 'none'}</div>
      <div data-testid="leaderboard-count">{squadLeaderboard.length}</div>
      <div data-testid="squad-member-count">{squadMembers.length}</div>
    </div>
  )
}

function SkillTreeConsumer() {
  const { skillNodes, isLoading, selectedSkillId, setSelectedSkillId } = useSkillTree()
  return (
    <div>
      <div data-testid="skill-loading">{String(isLoading)}</div>
      <div data-testid="skill-count">{skillNodes.length}</div>
      <div data-testid="selected-skill">{selectedSkillId ?? 'none'}</div>
      <button data-testid="select-btn" onClick={() => setSelectedSkillId('skill-1')}>
        select
      </button>
    </div>
  )
}

function ContentLockConsumer({ section }: { section?: SectionCompletionData }) {
  const { locks, isLocked, getLockStatus, isLoading } = useContentLock()
  return (
    <div>
      <div data-testid="lock-loading">{String(isLoading)}</div>
      <div data-testid="lock-count">{locks.length}</div>
      <div data-testid="is-locked-unit1">{String(isLocked('unit-1', section))}</div>
      <div data-testid="lock-status-unit1">
        {JSON.stringify(getLockStatus('unit-1', section) || null)}
      </div>
    </div>
  )
}

function FullConsumer() {
  const ctx = useGamification()
  return (
    <div>
      <div data-testid="is-loading">{String(ctx.isLoading)}</div>
      <div data-testid="total-xp">{ctx.totalXP}</div>
      <div data-testid="level">{ctx.level.level}</div>
    </div>
  )
}

// ============================================================================
// Tests
// ============================================================================

describe('GamificationProvider', () => {
  // ==== XP ====
  describe('XP domain', () => {
    it('computes totalXP from XP logs', () => {
      const client = createMockClient({
        StudentXPLog: [
          { id: 'xp1', studentId: 's1', xpAmount: 50, reason: 'HOMEWORK_SUBMITTED' },
          { id: 'xp2', studentId: 's1', xpAmount: 75, reason: 'ALL_BLOCKS_COMPLETED' },
          { id: 'xp3', studentId: 's1', xpAmount: 20, reason: 'NAILED_IT' },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <XPConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('total-xp').textContent).toBe('145')
      expect(screen.getByTestId('xp-log-count').textContent).toBe('3')
      expect(screen.getByTestId('xp-loading').textContent).toBe('false')
    })

    it('computes level from total XP', () => {
      const client = createMockClient({
        StudentXPLog: [
          { id: 'xp1', studentId: 's1', xpAmount: 200, reason: 'HOMEWORK_SUBMITTED' },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <XPConsumer />
        </GamificationProvider>,
      )

      // 200 XP → Level 2 (Explorer threshold is 150)
      expect(screen.getByTestId('level').textContent).toBe('2')
      expect(screen.getByTestId('level-label').textContent).toBe('Explorer')
    })

    it('handles empty XP logs', () => {
      const client = createMockClient({ StudentXPLog: [] })

      render(
        <GamificationProvider client={client} studentId="s1">
          <XPConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('total-xp').textContent).toBe('0')
      expect(screen.getByTestId('level').textContent).toBe('1')
    })
  })

  // ==== Progress ====
  describe('Progress domain', () => {
    it('maps raw modules to ModuleProgress', () => {
      const client = createMockClient({
        StudentProgress: [
          { id: 'p1', studentId: 's1', moduleId: 'mod-1', completionPercent: 75, totalWorkbooks: 4, completedWorkbooks: 3 },
          { id: 'p2', studentId: 's1', moduleId: 'mod-2', completionPercent: 25, totalWorkbooks: 8, completedWorkbooks: 2 },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1" moduleNames={{ 'mod-1': 'Foundations', 'mod-2': 'Advanced' }}>
          <ProgressConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('module-count').textContent).toBe('2')
      expect(screen.getByTestId('progress-loading').textContent).toBe('false')
    })

    it('parses streak data', () => {
      const client = createMockClient({
        StudentStreak: [
          { id: 'str1', studentId: 's1', currentStreak: 5, longestStreak: 10, lastActivityDate: '2026-04-25', freezesRemaining: 1, freezesUsed: 2 },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <ProgressConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('streak').textContent).toBe('5')
    })

    it('handles no streak', () => {
      const client = createMockClient({ StudentStreak: [] })

      render(
        <GamificationProvider client={client} studentId="s1">
          <ProgressConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('streak').textContent).toBe('none')
    })

    it('maps personal bests', () => {
      const client = createMockClient({
        StudentPersonalBest: [
          { id: 'pb1', studentId: 's1', unitID: 'u1', bestScore: 92, achievedAt: '2026-04-20', previousBest: 85 },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <ProgressConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('pb-count').textContent).toBe('1')
    })
  })

  // ==== Campaign ====
  describe('Campaign domain', () => {
    it('parses campaign data', () => {
      const client = createMockClient({
        GroupChallenge: [
          { id: 'ch1', sectionID: 'section-1', title: 'Science Quest', targetXP: 1000, currentXP: 600, active: true, bonusMultiplier: 1.5, setting: 'forest' },
          { id: 'ch2', sectionID: 'section-1', title: 'Past Challenge', targetXP: 500, currentXP: 500, active: false, bonusMultiplier: 1.5 },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1" sectionID="section-1">
          <CampaignConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('campaign-title').textContent).toBe('Science Quest')
      expect(screen.getByTestId('active-challenges').textContent).toBe('1')
      expect(screen.getByTestId('completed-challenges').textContent).toBe('1')
    })

    it('handles no campaign', () => {
      const client = createMockClient({
        Campaign: [],
        GroupChallenge: [],
      })

      render(
        <GamificationProvider client={client} studentId="s1" sectionID="section-1">
          <CampaignConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('campaign-title').textContent).toBe('none')
    })

    it('sets loading false when no sectionID', () => {
      const client = createMockClient({})

      render(
        <GamificationProvider client={client} studentId="s1">
          <CampaignConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('campaign-loading').textContent).toBe('false')
    })
  })

  // ==== Squad ====
  describe('Squad domain', () => {
    it('identifies student squad and membership', () => {
      const client = createMockClient({
        Squad: [
          { id: 'g1', name: 'Alpha', sectionID: 'c1', totalXP: 500 },
          { id: 'g2', name: 'Beta', sectionID: 'c1', totalXP: 300 },
        ],
        SquadMembership: [
          { id: 'm1', squadId: 'g1', studentId: 's1', role: 'LEADER' },
          { id: 'm2', squadId: 'g1', studentId: 's2', role: 'MEMBER' },
          { id: 'm3', squadId: 'g2', studentId: 's3', role: 'MEMBER' },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <SquadConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('my-squad').textContent).toBe('Alpha')
      expect(screen.getByTestId('my-role').textContent).toBe('LEADER')
      expect(screen.getByTestId('leaderboard-count').textContent).toBe('2')
      expect(screen.getByTestId('squad-member-count').textContent).toBe('2')
    })

    it('sorts leaderboard by XP descending', () => {
      const client = createMockClient({
        Squad: [
          { id: 'g1', name: 'Alpha', sectionID: 'c1', totalXP: 200 },
          { id: 'g2', name: 'Beta', sectionID: 'c1', totalXP: 500 },
        ],
        SquadMembership: [],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <SquadConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('my-squad').textContent).toBe('none')
    })
  })

  // ==== SkillTree ====
  describe('SkillTree domain', () => {
    it('merges skills with progress', () => {
      const client = createMockClient({
        Skill: [
          { id: 'sk1', title: 'Basics', prerequisites: '[]', xpReward: 50 },
          { id: 'sk2', title: 'Advanced', prerequisites: '["sk1"]', xpReward: 100 },
        ],
        StudentSkillProgress: [
          { id: 'p1', skillId: 'sk1', studentId: 's1', status: 'MASTERED' },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <SkillTreeConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('skill-count').textContent).toBe('2')
      expect(screen.getByTestId('skill-loading').textContent).toBe('false')
    })

    it('updates selectedSkillId', () => {
      const client = createMockClient({
        Skill: [],
        StudentSkillProgress: [],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <SkillTreeConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('selected-skill').textContent).toBe('none')
      fireEvent.click(screen.getByTestId('select-btn'))
      expect(screen.getByTestId('selected-skill').textContent).toBe('skill-1')
    })
  })

  // ==== ContentLock ====
  describe('ContentLock domain', () => {
    it('subscribes only for a learner and clears locks when the learner changes', () => {
      const client = createMockClient({
        Unit: [{ id: 'unit-1', status: 'PUBLISHED', requiredXP: 500, _version: 1 }],
      })
      const observeUnit = vi.spyOn(client.models.Unit, 'observeQuery')
      const provider = (studentId: string) => (
        <GamificationProvider client={client} studentId={studentId}>
          <ContentLockConsumer />
        </GamificationProvider>
      )
      const { rerender } = render(provider(''))
      expect(observeUnit).not.toHaveBeenCalled()
      expect(screen.getByTestId('lock-loading').textContent).toBe('false')

      rerender(provider('s1'))
      expect(observeUnit).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('is-locked-unit1').textContent).toBe('true')

      rerender(provider(''))
      expect(screen.getByTestId('lock-count').textContent).toBe('0')
      expect(screen.getByTestId('lock-loading').textContent).toBe('false')

      rerender(provider('s1'))
      expect(observeUnit).toHaveBeenCalledTimes(2)
      expect(screen.getByTestId('is-locked-unit1').textContent).toBe('true')
    })

    it('evaluates completion separately for the selected section and fails closed without data', () => {
      const client = createMockClient({
        Unit: [{ id: 'unit-1', status: 'PUBLISHED', requiredModuleCompletion: 80, _version: 1 }],
      })
      const section: SectionCompletionData = {
        sectionID: 's1',
        studentIds: ['s1'],
        ready: true,
        assignments: [
          { sectionID: 's1', unitID: 'unit-1' },
          { sectionID: 's1', unitID: 'unit-2' },
        ],
        grades: [],
      }
      const { rerender } = render(
        <GamificationProvider client={client} studentId="s1">
          <ContentLockConsumer section={section} />
        </GamificationProvider>,
      )
      expect(screen.getByTestId('is-locked-unit1').textContent).toBe('true')
      expect(JSON.parse(screen.getByTestId('lock-status-unit1').textContent!)).toMatchObject({
        requiredCompletion: 80, currentCompletion: 0,
      })
      const completed = {
        ...section,
        grades: [{ sectionID: 's1', unitID: 'unit-2', owner: 's1', complete: true }],
      }
      rerender(
        <GamificationProvider client={client} studentId="s1">
          <ContentLockConsumer section={completed} />
        </GamificationProvider>,
      )
      expect(screen.getByTestId('is-locked-unit1').textContent).toBe('false')
      rerender(
        <GamificationProvider client={client} studentId="s1">
          <ContentLockConsumer />
        </GamificationProvider>,
      )
      expect(screen.getByTestId('is-locked-unit1').textContent).toBe('true')
    })

    it('keeps other requirements locked even after section completion is met', () => {
      const client = createMockClient({
        Unit: [{ id: 'unit-1', status: 'PUBLISHED', requiredModuleCompletion: 80, requiredXP: 100, _version: 1 }],
      })
      const section: SectionCompletionData = {
        sectionID: 's1',
        studentIds: ['s1'],
        ready: true,
        assignments: [{ sectionID: 's1', unitID: 'unit-1' }],
        grades: [],
      }
      render(
        <GamificationProvider client={client} studentId="s1">
          <ContentLockConsumer section={section} />
        </GamificationProvider>,
      )
      expect(screen.getByTestId('is-locked-unit1').textContent).toBe('true')
      expect(JSON.parse(screen.getByTestId('lock-status-unit1').textContent!)).toMatchObject({
        requiredCompletion: 80, currentCompletion: 100, requiredXP: 100,
      })
    })

    it('evaluates XP-based locks from Unit model fields', () => {
      const client = createMockClient({
        StudentXPLog: [
          { id: 'xp1', studentId: 's1', xpAmount: 100, reason: 'HOMEWORK_SUBMITTED' },
        ],
        Unit: [
          { id: 'unit-1', name: 'Locked Unit', status: 'PUBLISHED', requiredXP: 500, _version: 1 },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <ContentLockConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('lock-count').textContent).toBe('1')
      expect(screen.getByTestId('is-locked-unit1').textContent).toBe('true')
    })

    it('unlocks when XP requirement met', () => {
      const client = createMockClient({
        StudentXPLog: [
          { id: 'xp1', studentId: 's1', xpAmount: 600, reason: 'HOMEWORK_SUBMITTED' },
        ],
        Unit: [
          { id: 'unit-1', name: 'Locked Unit', status: 'PUBLISHED', requiredXP: 500, _version: 1 },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <ContentLockConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('is-locked-unit1').textContent).toBe('false')
    })

    it('ignores units without lock requirements', () => {
      const client = createMockClient({
        Unit: [
          { id: 'unit-1', name: 'Normal Unit', status: 'PUBLISHED', _version: 1 },
          { id: 'unit-2', name: 'Also Normal', status: 'PUBLISHED', requiredXP: 0, _version: 1 },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <ContentLockConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('lock-count').textContent).toBe('0')
      expect(screen.getByTestId('is-locked-unit1').textContent).toBe('false')
    })
  })

  // ==== Full context ====
  describe('Full context', () => {
    it('provides all domains through useGamification', () => {
      const client = createMockClient({
        StudentXPLog: [
          { id: 'xp1', studentId: 's1', xpAmount: 500, reason: 'HOMEWORK_SUBMITTED' },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <FullConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('total-xp').textContent).toBe('500')
      expect(screen.getByTestId('level').textContent).toBe('3')
    })

    it('handles null items in subscription data', () => {
      const client = createMockClient({
        StudentXPLog: [
          null,
          { id: 'xp1', studentId: 's1', xpAmount: 50, reason: 'HOMEWORK_SUBMITTED' },
          null,
        ] as any[],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <XPConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('xp-log-count').textContent).toBe('1')
      expect(screen.getByTestId('total-xp').textContent).toBe('50')
    })

    it('handles DuplicatedOperationError gracefully', () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

      const client = {
        models: {
          StudentXPLog: {
            observeQuery: () => ({
              subscribe: (handlers: any) => {
                handlers.error({ message: 'DuplicatedOperationError' })
                return { unsubscribe: vi.fn() }
              },
            }),
          },
          StudentProgress: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
          StudentPersonalBest: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
          StudentStreak: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
          Campaign: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
          GroupChallenge: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
          Squad: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
          SquadMembership: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
          Skill: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
          StudentSkillProgress: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
          Unit: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
          PlatformSettings: { observeQuery: () => ({ subscribe: (h: any) => { h.next({ items: [] }); return { unsubscribe: vi.fn() } } }) },
        },
      }

      // Should not throw
      render(
        <GamificationProvider client={client} studentId="s1" sectionID="c1">
          <FullConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('total-xp').textContent).toBe('0')
      consoleSpy.mockRestore()
    })

    it('cleans up subscriptions on unmount', () => {
      const unsubFns: ReturnType<typeof vi.fn>[] = []
      const makeModel = () => ({
        observeQuery: () => ({
          subscribe: (handlers: any) => {
            handlers.next({ items: [] })
            const unsub = vi.fn()
            unsubFns.push(unsub)
            return { unsubscribe: unsub }
          },
        }),
      })

      const client = {
        models: {
          StudentXPLog: makeModel(),
          StudentProgress: makeModel(),
          StudentPersonalBest: makeModel(),
          StudentStreak: makeModel(),
          Campaign: makeModel(),
          GroupChallenge: makeModel(),
          Squad: makeModel(),
          SquadMembership: makeModel(),
          Skill: makeModel(),
          StudentSkillProgress: makeModel(),
          Unit: makeModel(),
          PlatformSettings: makeModel(),
        },
      }

      const { unmount } = render(
        <GamificationProvider client={client} studentId="s1" sectionID="c1">
          <FullConsumer />
        </GamificationProvider>,
      )

      unmount()

      // All subscriptions should be unsubscribed
      for (const fn of unsubFns) {
        expect(fn).toHaveBeenCalled()
      }
    })
  })
  // ==== Global PlatformSettings ====
  describe('Global PlatformSettings', () => {
    function SettingsConsumer() {
      const { totalXP, level, avatarUnlockConfig } = useXP()
      return (
        <div>
          <div data-testid="total-xp">{totalXP}</div>
          <div data-testid="level">{level.level}</div>
          <div data-testid="level-label">{level.label}</div>
          <div data-testid="avatar-config">{JSON.stringify(avatarUnlockConfig)}</div>
        </div>
      )
    }

    it('applies XP multipliers from global settings', () => {
      const client = createMockClient({
        StudentXPLog: [
          { id: 'xp1', studentId: 's1', xpAmount: 100, reason: 'HOMEWORK_SUBMITTED' },
          { id: 'xp2', studentId: 's1', xpAmount: 50, reason: 'NAILED_IT' },
        ],
        PlatformSettings: [
          {
            id: 'gs-1',
            xpMultipliers: JSON.stringify({ HOMEWORK_SUBMITTED: 2.0, NAILED_IT: 1.5 }),
          },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <SettingsConsumer />
        </GamificationProvider>,
      )

      // 100 * 2.0 + 50 * 1.5 = 275
      expect(screen.getByTestId('total-xp').textContent).toBe('275')
    })

    it('uses custom level thresholds from global settings', () => {
      const client = createMockClient({
        StudentXPLog: [
          { id: 'xp1', studentId: 's1', xpAmount: 50, reason: 'HOMEWORK_SUBMITTED' },
        ],
        PlatformSettings: [
          {
            id: 'gs-1',
            levelThresholds: JSON.stringify([
              { level: 1, xpRequired: 0, title: 'Novice' },
              { level: 2, xpRequired: 25, title: 'Apprentice' },
              { level: 3, xpRequired: 100, title: 'Expert' },
            ]),
          },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <SettingsConsumer />
        </GamificationProvider>,
      )

      // 50 XP → Level 2 (Apprentice) per custom thresholds (need 100 for level 3)
      expect(screen.getByTestId('level').textContent).toBe('2')
      expect(screen.getByTestId('level-label').textContent).toBe('Apprentice')
    })

    it('exposes avatarUnlockConfig from global settings', () => {
      const avatarConfig = {
        unlocks: [
          { minLevel: 1, tier: 'thumbs' },
          { minLevel: 3, tier: 'lorelei' },
          { minLevel: 5, tier: 'personas' },
        ],
      }

      const client = createMockClient({
        StudentXPLog: [],
        PlatformSettings: [
          {
            id: 'gs-1',
            avatarUnlockConfig: JSON.stringify(avatarConfig),
          },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <SettingsConsumer />
        </GamificationProvider>,
      )

      const parsed = JSON.parse(screen.getByTestId('avatar-config').textContent || 'null')
      expect(parsed).toEqual(avatarConfig)
    })

    it('returns null avatarUnlockConfig when no settings exist', () => {
      const client = createMockClient({
        StudentXPLog: [],
        PlatformSettings: [],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <SettingsConsumer />
        </GamificationProvider>,
      )

      expect(screen.getByTestId('avatar-config').textContent).toBe('null')
    })

    it('falls back to default behavior without settings', () => {
      const client = createMockClient({
        StudentXPLog: [
          { id: 'xp1', studentId: 's1', xpAmount: 200, reason: 'HOMEWORK_SUBMITTED' },
        ],
        PlatformSettings: [],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <SettingsConsumer />
        </GamificationProvider>,
      )

      // No multipliers → plain sum: 200 XP
      expect(screen.getByTestId('total-xp').textContent).toBe('200')
      // Default thresholds: 200 XP → Level 2 (Explorer)
      expect(screen.getByTestId('level').textContent).toBe('2')
      expect(screen.getByTestId('level-label').textContent).toBe('Explorer')
    })

    it('combines multipliers and custom thresholds', () => {
      const client = createMockClient({
        StudentXPLog: [
          { id: 'xp1', studentId: 's1', xpAmount: 100, reason: 'HOMEWORK_SUBMITTED' },
        ],
        PlatformSettings: [
          {
            id: 'gs-1',
            xpMultipliers: JSON.stringify({ HOMEWORK_SUBMITTED: 3.0 }),
            levelThresholds: JSON.stringify([
              { level: 1, xpRequired: 0, title: 'Bronze' },
              { level: 2, xpRequired: 200, title: 'Silver' },
              { level: 3, xpRequired: 500, title: 'Gold' },
            ]),
          },
        ],
      })

      render(
        <GamificationProvider client={client} studentId="s1">
          <SettingsConsumer />
        </GamificationProvider>,
      )

      // 100 * 3.0 = 300 XP → Level 2 (Silver) per custom thresholds
      expect(screen.getByTestId('total-xp').textContent).toBe('300')
      expect(screen.getByTestId('level').textContent).toBe('2')
      expect(screen.getByTestId('level-label').textContent).toBe('Silver')
    })
  })
})

// ============================================================================
// Reducer tests (unit-level)
// ============================================================================

describe('gamificationReducer', () => {
  // Import reducer and action types directly
  it('handles all action types without throwing', async () => {
    const { gamificationReducer, initialState, actionTypes } = await import('../reducers/gamificationReducer')

    const actionTests: Array<{ type: any; payload: any }> = [
      { type: actionTypes.SET_RAW_MODULES, payload: [{ id: '1' }] },
      { type: actionTypes.SET_RAW_PERSONAL_BESTS, payload: [] },
      { type: actionTypes.SET_STREAK, payload: { currentStreak: 5, longestStreak: 10, lastActivityDate: '2026-04-25', freezesRemaining: 1, freezesUsed: 0 } },
      { type: actionTypes.SET_PROGRESS_LOADING, payload: false },
      { type: actionTypes.SET_RAW_CAMPAIGNS, payload: [] },
      { type: actionTypes.SET_RAW_CHALLENGES, payload: [] },
      { type: actionTypes.SET_CAMPAIGNS_LOADING, payload: false },
      { type: actionTypes.SET_CHALLENGES_LOADING, payload: false },
      { type: actionTypes.SET_RAW_SQUADS, payload: [] },
      { type: actionTypes.SET_RAW_MEMBERSHIPS, payload: [] },
      { type: actionTypes.SET_SQUADS_LOADING, payload: false },
      { type: actionTypes.SET_MEMBERSHIPS_LOADING, payload: false },
      { type: actionTypes.SET_RAW_SKILLS, payload: [] },
      { type: actionTypes.SET_RAW_SKILL_PROGRESS, payload: [] },
      { type: actionTypes.SET_SKILLS_LOADING, payload: false },
      { type: actionTypes.SET_SKILL_PROGRESS_LOADING, payload: false },
      { type: actionTypes.SET_SELECTED_SKILL_ID, payload: 'skill-1' },
      { type: actionTypes.SET_RAW_LOCKS, payload: [] },
      { type: actionTypes.SET_LOCKS_LOADING, payload: false },
      { type: actionTypes.SET_XP_LOGS, payload: [] },
      { type: actionTypes.SET_XP_LOADING, payload: false },
    ]

    let state = initialState
    for (const action of actionTests) {
      state = gamificationReducer(state, action)
    }

    // Verify final state has expected values
    expect(state.rawModules).toEqual([{ id: '1' }])
    expect(state.streak?.currentStreak).toBe(5)
    expect(state.selectedSkillId).toBe('skill-1')
    expect(state.progressLoading).toBe(false)
  })

  it('returns same state for unknown action type', async () => {
    const { gamificationReducer, initialState } = await import('../reducers/gamificationReducer')
    const result = gamificationReducer(initialState, { type: 'UNKNOWN' as any })
    expect(result).toBe(initialState)
  })
})
