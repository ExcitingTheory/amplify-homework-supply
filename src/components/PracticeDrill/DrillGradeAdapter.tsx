/**
 * @fileoverview DrillGradeAdapter — Provides a UnitContext override that lets
 * the existing Editor3/Workbook render AI-generated drill content.
 *
 * Supplies:
 *  • A synthetic `unit` whose `data` field contains the drill Lexical JSON
 *    (so WorkbookStatePlugin loads it automatically).
 *  • A local `grade.data` / `saveGrade` pair backed by React state, so graded
 *    block components function normally and show their results at once.
 *  • The attempt's real practice grade: started by the backend on the first
 *    answer (startGrade with the practice session), it receives the answers
 *    with their signed server verdicts, so the stored scores are the
 *    server's. Each new set of blocks (a new drill or a retry) is a new attempt.
 *  • Disables unit-level completion / workbook collaboration side effects.
 *
 * Wrap the real `<Workbook />` in this adapter and it "just works".
 */

import React, { useCallback, useRef, useMemo, useContext } from 'react'
import UnitContext from '../../context/unitContext'
import { buildDrillEditorState } from './buildDrillEditorState'
import type { PracticeDrillBlock } from './buildDrillEditorState'
import DictionaryContext from '../../context/dictionaryContext'
import { registerUnitGradingData } from '../../utils/grading/browser'
import { runGradeAction } from '../../utils/gradeActions'

// ============================================================================
// Types
// ============================================================================

interface DrillGradeAdapterProps {
  /** Drill session ID */
  sessionId: string
  /** AI-generated drill blocks */
  blocks: PracticeDrillBlock[]
  /** Called when grade data changes */
  onGradeChange?: (gradeData: Record<string, any>, stats: DrillStats) => void
  children: React.ReactNode
}

export interface DrillStats {
  blocksCompleted: number
  accuracy: number
  complete: boolean
}

// ============================================================================
// Component
// ============================================================================

export default function DrillGradeAdapter({
  sessionId,
  blocks,
  onGradeChange,
  children,
}: DrillGradeAdapterProps) {
  const parentContext = useContext(UnitContext)
  const { wordMapId: dictionary } = useContext(DictionaryContext)
  const gradeDataRef = useRef<Record<string, any>>({})
  const [gradeData, setGradeData] = React.useState<Record<string, any>>({})

  // Count graded blocks
  const gradedBlockCount = useMemo(
    () => blocks.filter((b) =>
      ['quiz', 'answer', 'meaning-association', 'custom-answer'].includes(b.type),
    ).length,
    [blocks],
  )

  // Build Lexical editor state JSON from drill blocks.
  // This becomes unit.data so WorkbookStatePlugin loads it.
  const editorStateJSON = useMemo(
    () => (blocks.length > 0 ? JSON.stringify(buildDrillEditorState(blocks, dictionary)) : null),
    [blocks, dictionary],
  )

  // Synthetic unit object — WorkbookStatePlugin reads unit.data
  // Drill blocks are graded in the browser first by the shared rules
  // (utils/grading), against the drill's own content.
  const parentQuestions = (parentContext as any)?.questionBank
  React.useEffect(() => {
    if (!editorStateJSON) return undefined
    return registerUnitGradingData(`drill-${sessionId}`, {
      contents: [editorStateJSON],
      words: (dictionary || {}) as any,
      questions: parentQuestions || {},
    })
  }, [sessionId, editorStateJSON, dictionary, parentQuestions])

  const syntheticUnit = useMemo(() => ({
    id: `drill-${sessionId}`,
    name: 'Practice Drill',
    data: editorStateJSON,
    _version: 1,
  }), [sessionId, editorStateJSON])

  // The attempt's practice grade on the server; null until the first answer.
  const [serverGrade, setServerGrade] = React.useState<Record<string, any> | null>(null)
  const serverGradeRef = useRef<Record<string, any> | null>(null)
  const startingRef = useRef<Promise<Record<string, any>> | null>(null)
  React.useEffect(() => {
    serverGradeRef.current = null
    startingRef.current = null
    setServerGrade(null)
  }, [sessionId, blocks])

  const applyServerGrade = useCallback((next: Record<string, any> | null | undefined) => {
    if (!next?.id) return
    const current = serverGradeRef.current
    if (current && current.id !== next.id) return
    if (current && Number(current._version ?? 0) > Number(next._version ?? 0)) return
    serverGradeRef.current = next
    setServerGrade(next)
  }, [])

  // Answer recorders call this before their first save (useResponseRecorder).
  const createGrade = useCallback(async () => {
    if (serverGradeRef.current?.id) return serverGradeRef.current
    if (!startingRef.current) {
      const starting = runGradeAction('startGrade', { practiceSessionID: sessionId })
        .then(({ grade: started }) => {
          if (!started?.id) throw new Error('Could not start the practice grade')
          serverGradeRef.current = started
          setServerGrade(started)
          return started
        })
        .catch((error) => {
          if (startingRef.current === starting) startingRef.current = null
          throw error
        })
      startingRef.current = starting
    }
    return startingRef.current
  }, [sessionId])

  // Graded components read grade.data[blockKey] (this device's state) and
  // save answers to grade.id.
  const grade = useMemo(() => ({
    ...(serverGrade ?? {}),
    id: serverGrade?.id,
    data: gradeData,
    complete: false,
    accuracy: null,
  }), [serverGrade, gradeData])

  // Stats computation
  const computeStats = useCallback((data: Record<string, any>): DrillStats => {
    const entries = Object.values(data)
    const completed = entries.filter((e) => e?.complete === true).length
    const accuracies = entries
      .filter((e) => e?.complete === true && typeof e?.accuracy === 'number')
      .map((e) => e.accuracy)
    // Normalize: QuizComponent uses 0-100, MeaningAssociation uses 0-1
    const normalizedAccuracies = accuracies.map((a) => (a <= 1 ? a * 100 : a))
    const avgAccuracy = normalizedAccuracies.length > 0
      ? Math.round(normalizedAccuracies.reduce((s, v) => s + v, 0) / normalizedAccuracies.length)
      : 0

    return {
      blocksCompleted: completed,
      accuracy: avgAccuracy,
      complete: gradedBlockCount > 0 && completed >= gradedBlockCount,
    }
  }, [gradedBlockCount])

  // Local saveGrade — no DynamoDB write
  const saveGrade = useCallback(async (data: Record<string, any>) => {
    gradeDataRef.current = data
    setGradeData({ ...data })

    const stats = computeStats(data)
    onGradeChange?.(data, stats)
  }, [computeStats, onGradeChange])

  // Override UnitContext with drill-specific values
  const contextValue = useMemo(() => ({
    ...parentContext,
    // Synthetic unit with drill content as Lexical JSON
    unit: syntheticUnit,
    // Local grade state, and the attempt's grade on the server
    grade,
    saveGrade,
    createGrade,
    applyServerGrade,
    rubric: new Array(gradedBlockCount).fill(null),
    // Prevent real unit completion logic
    showUnitComplete: false,
    setShowUnitComplete: () => {},
    // Stub workbook collaboration (drills don't use tutor cursors etc.)
    workbook: { setFeedback: () => {} },
    workbookEnabled: false,
    workbookStats: null,
    // Empty recent grades — no re-take flow for drills
    recentGrades: [],
  }), [parentContext, syntheticUnit, grade, saveGrade, createGrade, applyServerGrade, gradedBlockCount])

  return (
    <UnitContext.Provider value={contextValue as any}>
      {children}
    </UnitContext.Provider>
  )
}
