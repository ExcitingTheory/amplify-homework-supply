/**
 * Tests for GamificationProviderWrapper
 *
 * Validates sectionID derivation from Cognito groups, no-auth passthrough,
 * and correct prop forwarding to GamificationProvider.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'

// ============================================================================
// Mocks
// ============================================================================

// Track props passed to GamificationProvider
const providerSpy = vi.fn()

vi.mock('../gamificationContext', () => ({
  GamificationProvider: ({ children, ...props }: any) => {
    providerSpy(props)
    return <div data-testid="gamification-provider">{children}</div>
  },
}))

vi.mock('../../components/Gamification/GamificationToastLayer', () => ({
  GamificationToastLayer: () => <div data-testid="toast-layer" />,
}))

vi.mock('../../utils/amplifyClient', () => ({
  getAmplifyClient: () => ({ __mock: true }),
}))

// We need to provide AuthContext values, so we import it and wrap our component
import AuthContext from '../authContext'
import SectionContext from '../sectionContext'
import { GamificationProviderWrapper } from '../gamificationProviderWrapper'

// ============================================================================
// Helpers
// ============================================================================

function renderWithAuth(authValue: Record<string, any>) {
  return render(
    <AuthContext.Provider value={authValue as any}>
      <GamificationProviderWrapper sectionID={undefined}>
        <div data-testid="child">Hello</div>
      </GamificationProviderWrapper>
    </AuthContext.Provider>,
  )
}

// ============================================================================
// Tests
// ============================================================================

describe('GamificationProviderWrapper', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders children directly when no user is logged in', () => {
    renderWithAuth({ user: null, session: null })

    expect(screen.getByTestId('child')).toBeDefined()
    // GamificationProvider is always rendered so hooks never read static defaults
    expect(screen.getByTestId('gamification-provider')).toBeDefined()
    expect(providerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: '',
      }),
    )
  })

  it('wraps children in GamificationProvider when user exists', () => {
    renderWithAuth({
      user: { username: 'student-1' },
      session: { groups: [] },
    })

    expect(screen.getByTestId('gamification-provider')).toBeDefined()
    expect(screen.getByTestId('child')).toBeDefined()
    expect(screen.getByTestId('toast-layer')).toBeDefined()
    expect(providerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: 'student-1',
      }),
    )
  })

  it('derives sectionID from learner section group', () => {
    renderWithAuth({
      user: { username: 'student-1' },
      session: { groups: ['section-abc123-learners'] },
    })

    expect(providerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: 'student-1',
        sectionID: 'abc123',
      }),
    )
  })

  it('derives sectionID from instructor section group', () => {
    renderWithAuth({
      user: { username: 'instructor-1' },
      session: { groups: ['Admins', 'section-myClass-instructors', 'Instructors'] },
    })

    expect(providerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: '',
        sectionID: 'myClass',
      }),
    )
  })

  it('returns first matching section group as sectionID', () => {
    renderWithAuth({
      user: { username: 'student-1' },
      session: {
        groups: ['section-first-learners', 'section-second-learners'],
      },
    })

    expect(providerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        sectionID: 'first',
      }),
    )
  })

  it('passes undefined sectionID when no section groups match', () => {
    renderWithAuth({
      user: { username: 'student-1' },
      session: { groups: ['SomeOtherGroup'] },
    })

    expect(providerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: 'student-1',
        sectionID: undefined,
      }),
    )
  })

  it('handles missing session.groups gracefully', () => {
    renderWithAuth({
      user: { username: 'student-1' },
      session: {},
    })

    expect(providerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        sectionID: undefined,
      }),
    )
  })

  it('falls back to user.attributes.sub when username is missing', () => {
    renderWithAuth({
      user: { attributes: { sub: 'sub-uuid-123' } },
      session: { groups: [] },
    })

    expect(providerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: 'sub-uuid-123',
      }),
    )
  })

  it('handles section IDs with hyphens in the group name', () => {
    renderWithAuth({
      user: { username: 'student-1' },
      session: { groups: ['section-my-class-2026-learners'] },
    })

    // Non-greedy match should capture 'my-class-2026'
    expect(providerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        sectionID: 'my-class-2026',
      }),
    )
  })

  describe('inside another wrapper', () => {
    const renderNested = (sectionID?: string, sectionContext?: any) => {
      const page = (
        <GamificationProviderWrapper sectionID={sectionID}>
          <div data-testid="child">Hello</div>
        </GamificationProviderWrapper>
      )
      return render(
        <AuthContext.Provider
          value={{ user: { username: 'student-1' }, session: { groups: [] } } as any}
        >
          <GamificationProviderWrapper sectionID={undefined}>
            {sectionContext ? (
              <SectionContext.Provider value={sectionContext}>{page}</SectionContext.Provider>
            ) : (
              page
            )}
          </GamificationProviderWrapper>
        </AuthContext.Provider>,
      )
    }

    it("reuses the app shell's provider for the same data", () => {
      renderNested()
      expect(screen.getByTestId('child')).toBeDefined()
      expect(screen.getAllByTestId('gamification-provider')).toHaveLength(1)
    })

    it('adds a provider without toasts for a page with section data', () => {
      renderNested(undefined, { sections: [], assignments: [], refetchSections: () => {} })
      expect(screen.getAllByTestId('gamification-provider')).toHaveLength(2)
      expect(screen.getAllByTestId('toast-layer')).toHaveLength(1)
    })

    it("scopes a provider to a page's section", () => {
      renderNested('section-9')
      expect(providerSpy).toHaveBeenCalledWith(
        expect.objectContaining({ explicitSectionID: 'section-9', celebrations: false }),
      )
    })
  })
})
