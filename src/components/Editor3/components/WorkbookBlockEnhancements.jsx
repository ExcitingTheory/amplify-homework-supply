/**
 * WorkbookBlockEnhancements — Adds the NailedIt badge and block history to any
 * graded workbook block. Block comments live in the editor's right-hand gutter
 * (see BlockCommentGutterPlugin).
 *
 * Wraps around the existing block content. Uses UnitContext to access
 * the workbook collaboration provider.
 */

import React from 'react'
import Box from '@mui/material/Box'
import UnitContext from '../../../context/unitContext'
import { BlockHistoryTimeline } from '../../Workbook/BlockHistoryTimeline'
import { NailedItBadge } from '../../Gamification/NailedItBadge'
import { useBlockHistory } from '../../../yjs/workbookHooks'

export function WorkbookBlockEnhancements({ blockId, nailedIt, children }) {
  const { workbook, workbookEnabled } = React.useContext(UnitContext)
  const provider = workbookEnabled ? workbook?.provider ?? null : null

  const { entries: historyEntries } = useBlockHistory(provider, blockId)

  return (
    <Box sx={{ position: 'relative' }}>
      {/* Block content */}
      {children}

      {/* NailedIt badge */}
      {nailedIt && (
        <Box sx={{ mt: 0.5 }}>
          <NailedItBadge />
        </Box>
      )}

      {/* Block history timeline */}
      {historyEntries.length > 0 && (
        <BlockHistoryTimeline entries={historyEntries} maxVisible={5} />
      )}
    </Box>
  )
}
