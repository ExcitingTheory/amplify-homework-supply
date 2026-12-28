# Storybook Story Inventory

**Generated:** 2026-12-23T12:47:09.278Z
**Total Story Files:** 71
**Total Story Variants:** 379
**Stories with Interaction Tests:** 62 (87.3%)

## Summary by Category

| Category | Story Files | Total Variants | With Tests |
|----------|-------------|----------------|------------|
| AI Assistant | 8 | 69 | 2 |
| Collaborative Chat | 1 | 10 | 1 |
| Content Management | 3 | 13 | 3 |
| Instructor Tools | 4 | 18 | 4 |
| Lesson Editor | 36 | 174 | 33 |
| Recording Studio | 4 | 26 | 4 |
| UI Components | 10 | 49 | 10 |
| Workbook | 5 | 20 | 5 |

## Stories by Category

### AI Assistant

#### 🧪 [💬 AI Assistant/Chat Sidebar](src/components/ChatSidebar.stories.jsx)

**Component:** `ChatSidebar`
**Variants:** 20
**File:** `src/components/ChatSidebar.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| GettingStarted | L115 | ✅ | ✅ |
| TranslationHelper | L214 | ✅ | ✅ |
| ContentCreation | L314 | ✅ | ✅ |
| WithFileAttachments | L887 | ✅ | ✅ |
| QuizGenerator | L962 | ✅ | ✅ |
| AnswerBlockGenerator | L1207 | ✅ | ✅ |
| MeaningAssociationGenerator | L1371 | ✅ | ✅ |
| CustomAnswerGenerator | L1541 | ✅ | ✅ |
| GrammarExplainer | L1708 | ✅ | ✅ |
| ConversationHistory | L1816 | ⬜ | ✅ |
| ToolCallSearch | L1932 | ⬜ | ✅ |
| ToolCallCreateUnit | L2058 | ⬜ | ✅ |
| ToolCallGenerateContent | L2197 | ⬜ | ✅ |
| ToolCallMultiStep | L2458 | ⬜ | ✅ |
| PageUnitEditor | L2824 | ✅ | ✅ |
| PageDashboard | L2872 | ✅ | ✅ |
| PageSectionsManagement | L2943 | ✅ | ✅ |
| PageWorkbookLearner | L2984 | ✅ | ✅ |
| PageRecordingStudio | L3025 | ✅ | ✅ |
| PageDictionaryAndSearch | L3066 | ✅ | ✅ |

#### ⚪ [💬 AI Assistant/AI Feedback Widget](src/components/AIFeedbackWidget.stories.jsx)

**Component:** `AIFeedbackWidget`
**Variants:** 6
**File:** `src/components/AIFeedbackWidget.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| ChatMessage | L31 | ⬜ | ⬜ |
| ContentCompletion | L44 | ⬜ | ⬜ |
| WithLabels | L56 | ⬜ | ⬜ |
| LargeButtons | L66 | ⬜ | ⬜ |
| InChatContext | L77 | ⬜ | ⬜ |
| WithCallback | L107 | ⬜ | ⬜ |

#### ⚪ [💬 AI Assistant/Components/Virtualized Message List](src/components/ChatSidebar/VirtualizedMessageList.stories.jsx)

**Component:** `VirtualizedMessageList`
**Variants:** 9
**File:** `src/components/ChatSidebar/VirtualizedMessageList.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Empty | L90 | ⬜ | ⬜ |
| FewMessages | L95 | ⬜ | ⬜ |
| ManyMessages | L107 | ⬜ | ⬜ |
| LargeConversation | L119 | ⬜ | ⬜ |
| WithToolCalls | L131 | ⬜ | ⬜ |
| StreamingMessage | L143 | ⬜ | ⬜ |
| CustomRendering | L167 | ⬜ | ⬜ |
| NoScrollButton | L200 | ⬜ | ⬜ |
| LargMessages | L213 | ⬜ | ⬜ |

#### 🧪 [💬 AI Assistant/Search Results](src/components/ChatSidebar/SearchResults.stories.jsx)

**Component:** `SearchResults`
**Variants:** 15
**File:** `src/components/ChatSidebar/SearchResults.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| AllResultTypes | L258 | ✅ | ⬜ |
| FilesOnly | L283 | ✅ | ⬜ |
| VocabularyOnly | L297 | ✅ | ⬜ |
| QuestionsOnly | L313 | ✅ | ⬜ |
| SectionsOnly | L330 | ✅ | ⬜ |
| UnitsOnly | L344 | ✅ | ⬜ |
| AssignmentsOnly | L357 | ✅ | ⬜ |
| LoadingState | L375 | ✅ | ⬜ |
| EmptyState | L392 | ✅ | ⬜ |
| HighRelevanceScores | L406 | ✅ | ✅ |
| LowRelevanceScores | L434 | ✅ | ✅ |
| LargeResultSet | L460 | ✅ | ✅ |
| WithoutUnitId | L521 | ✅ | ✅ |
| MinimalCallbacks | L550 | ✅ | ✅ |
| InConstrainedContainer | L575 | ✅ | ✅ |

#### ⚪ [💬 AI Assistant/Components/Recording Script Preview](src/components/ChatSidebar/RecordingScriptPreview.stories.jsx)

**Component:** `RecordingScriptPreview`
**Variants:** 3
**File:** `src/components/ChatSidebar/RecordingScriptPreview.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Conversation | L65 | ⬜ | ⬜ |
| VocabularyWord | L88 | ⬜ | ⬜ |
| QARecording | L108 | ⬜ | ⬜ |

#### ⚪ [💬 AI Assistant/Components/Editable Block Preview](src/components/ChatSidebar/EditableBlockPreview.stories.jsx)

**Component:** `EditableBlockPreview`
**Variants:** 5
**File:** `src/components/ChatSidebar/EditableBlockPreview.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| QuizBlock | L42 | ⬜ | ✅ |
| AnswerBlock | L82 | ⬜ | ⬜ |
| MeaningAssociationBlock | L121 | ⬜ | ⬜ |
| CustomAnswerBlock | L158 | ⬜ | ⬜ |
| WithRegenerate | L189 | ⬜ | ✅ |

#### ⚪ [💬 AI Assistant/Components/Block Insert Preview](src/components/ChatSidebar/BlockInsertPreview.stories.jsx)

**Component:** `BlockInsertPreview`
**Variants:** 6
**File:** `src/components/ChatSidebar/BlockInsertPreview.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| QuizBlock | L47 | ⬜ | ✅ |
| AnswerBlock | L164 | ⬜ | ✅ |
| MeaningAssociationBlock | L222 | ⬜ | ✅ |
| CustomAnswerBlock | L282 | ⬜ | ✅ |
| ContentBlock | L336 | ⬜ | ✅ |
| AllBlockTypes | L482 | ⬜ | ✅ |

#### ⚪ [💬 AI Assistant/Content Generation](src/components/Editor3/components/EnhancedGeneration.stories.jsx)

**Component:** `Unknown`
**Variants:** 5
**File:** `src/components/Editor3/components/EnhancedGeneration.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| UnifiedImageGeneration | L65 | ⬜ | ⬜ |
| UnifiedAudioGeneration | L95 | ⬜ | ⬜ |
| ImageMaskEditorDemo | L124 | ⬜ | ⬜ |
| CompleteWorkflow | L197 | ⬜ | ⬜ |
| FeatureDocumentation | L273 | ⬜ | ⬜ |

### Collaborative Chat

#### 🧪 [💬 Collaborative Chat/Chat Panel](src/components/Chat/Chat.stories.tsx)

**Component:** `ChatPanel`
**Variants:** 10
**File:** `src/components/Chat/Chat.stories.tsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L127 | ✅ | ⬜ |
| TopicListDefault | L145 | ✅ | ⬜ |
| TopicListWithActive | L162 | ✅ | ⬜ |
| TopicListEmpty | L179 | ✅ | ⬜ |
| ThreadViewWithMessages | L199 | ✅ | ⬜ |
| ThreadViewWithTyping | L222 | ✅ | ⬜ |
| ThreadViewEmpty | L245 | ⬜ | ⬜ |
| ComposerDefault | L266 | ✅ | ⬜ |
| ComposerWithReply | L282 | ✅ | ⬜ |
| MentionChipBot | L307 | ✅ | ⬜ |

### Content Management

#### 🧪 [📁 Content Management/Question Editor](src/components/QuestionEditor2.stories.jsx)

**Component:** `QuestionEditor2`
**Variants:** 2
**File:** `src/components/QuestionEditor2.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L93 | ✅ | ⬜ |
| Empty | L100 | ✅ | ✅ |

#### 🧪 [📁 Content Management/Dictionary Editor](src/components/DictionaryEditor2.stories.jsx)

**Component:** `DictionaryEditor2`
**Variants:** 3
**File:** `src/components/DictionaryEditor2.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L98 | ✅ | ⬜ |
| Empty | L105 | ✅ | ✅ |
| BulkImported | L211 | ✅ | ✅ |

#### 🧪 [📁 Content Management/File Manager](src/components/Editor3/components/FileManager2.stories.jsx)

**Component:** `FileManager2`
**Variants:** 8
**File:** `src/components/Editor3/components/FileManager2.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L556 | ⬜ | ✅ |
| WithExpandedContent | L579 | ⬜ | ✅ |
| AdaptiveFileDetails | L617 | ✅ | ⬜ |
| EmptyState | L645 | ⬜ | ✅ |
| ExpandedPDFContent | L672 | ⬜ | ✅ |
| CollapsibleScrollableDetails | L710 | ✅ | ⬜ |
| FilePreviews | L781 | ✅ | ⬜ |
| PdfThumbnailPreview | L846 | ✅ | ⬜ |

### Instructor Tools

#### 🧪 [📊 Instructor Tools/Dashboard](src/components/InstructorDashboard.stories.jsx)

**Component:** `InstructorDashboard`
**Variants:** 12
**File:** `src/components/InstructorDashboard.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| WithSections | L328 | ⬜ | ⬜ |
| SingleSection | L340 | ⬜ | ⬜ |
| NoSections | L352 | ⬜ | ⬜ |
| NoGradeData | L360 | ✅ | ⬜ |
| Loading | L379 | ⬜ | ⬜ |
| MobileViewport | L386 | ⬜ | ✅ |
| TabletViewport | L406 | ⬜ | ✅ |
| DesktopViewport | L426 | ⬜ | ✅ |
| MultiSectionMobile | L446 | ⬜ | ✅ |
| SingleSectionMobile | L466 | ⬜ | ✅ |
| FlaggedContent | L488 | ✅ | ⬜ |
| AtRiskStudents | L537 | ✅ | ⬜ |

#### 🧪 [📊 Instructor Tools/Section/Roster Enroll Dialog](src/components/Section/RosterEnrollDialog.stories.jsx)

**Component:** `RosterEnrollDialog`
**Variants:** 1
**File:** `src/components/Section/RosterEnrollDialog.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L17 | ✅ | ⬜ |

#### 🧪 [📊 Instructor Tools/Section/Bulk Due Date Dialog](src/components/Section/BulkDueDateDialog.stories.jsx)

**Component:** `BulkDueDateDialog`
**Variants:** 2
**File:** `src/components/Section/BulkDueDateDialog.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L61 | ✅ | ⬜ |
| NoAssignments | L67 | ✅ | ⬜ |

#### 🧪 [📊 Instructor Tools/Section/Accommodations Dialog](src/components/Section/AccommodationsDialog.stories.jsx)

**Component:** `AccommodationsDialog`
**Variants:** 3
**File:** `src/components/Section/AccommodationsDialog.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Empty | L24 | ✅ | ⬜ |
| WithExistingAccommodations | L30 | ✅ | ⬜ |
| NoStudents | L46 | ✅ | ⬜ |

### Lesson Editor

#### 🧪 [✏️ Lesson Editor/Toolbar](src/components/MainToolbar.stories.jsx)

**Component:** `MainToolbar`
**Variants:** 11
**File:** `src/components/MainToolbar.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| FullToolbar | L35 | ✅ | ✅ |
| PrivacyPolicyNavigation | L83 | ✅ | ⬜ |
| ControlSpacing | L106 | ✅ | ⬜ |
| ShellViewportHeight | L135 | ✅ | ⬜ |
| ControlSpacingDark | L154 | ⬜ | ⬜ |
| NotificationBadgeClipping | L159 | ✅ | ⬜ |
| NotificationBadgeClippingDark | L192 | ⬜ | ⬜ |
| SettingsMenuOnly | L197 | ✅ | ✅ |
| HelpMenuOnly | L241 | ✅ | ✅ |
| UserMenuOnly | L283 | ✅ | ✅ |
| JoinSectionDemo | L331 | ✅ | ✅ |

#### 🧪 [✏️ Lesson Editor/Workbook](src/components/Editor3/Workbook.stories.jsx)

**Component:** `Workbook`
**Variants:** 5
**File:** `src/components/Editor3/Workbook.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EmptyWorkbook | L629 | ⬜ | ✅ |
| WorkbookWithContent | L682 | ⬜ | ✅ |
| WorkbookWithProgress | L1554 | ⬜ | ✅ |
| KitchenSink | L3250 | ✅ | ✅ |
| DataPluginDemo | L4030 | ⬜ | ✅ |

#### 🧪 [✏️ Lesson Editor/Editor](src/components/Editor3/Editor.stories.jsx)

**Component:** `Editor`
**Variants:** 19
**File:** `src/components/Editor3/Editor.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EmptyEditorTextFormatting | L202 | ✅ | ✅ |
| EmptyEditorCustomBlocks | L289 | ✅ | ✅ |
| EditorWithContent | L534 | ⬜ | ✅ |
| DarkToolbarSurface | L556 | ✅ | ⬜ |
| KitchenSink | L653 | ⬜ | ✅ |
| LessonReadingFlow | L820 | ✅ | ⬜ |
| LessonReadingFlowDark | L889 | ⬜ | ⬜ |
| EditorGutterInteractions | L997 | ✅ | ⬜ |
| PromptAndCommentGutters | L1083 | ✅ | ⬜ |
| EditorGutterDark | L1161 | ✅ | ⬜ |
| LessonReadingFlowNarrow | L1178 | ⬜ | ⬜ |
| HeaderCollapsesOnScroll | L1187 | ✅ | ⬜ |
| ResponsiveWorkspace | L1227 | ✅ | ⬜ |
| LessonReadingFlowWorkbook | L1271 | ✅ | ⬜ |
| KeyboardShortcutsTest | L1303 | ✅ | ✅ |
| KeyboardShortcutsDemo | L1467 | ✅ | ✅ |
| KeyboardShortcutsTextFormatting | L1535 | ✅ | ✅ |
| KeyboardShortcutsBlockTypes | L1570 | ✅ | ✅ |
| KeyboardShortcutsAlignment | L1602 | ✅ | ✅ |

#### 🧪 [✏️ Lesson Editor/Media/YouTube](src/components/Editor3/plugins/YouTubePlugin.stories.jsx)

**Component:** `YouTubePlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/YouTubePlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L262 | ✅ | ⬜ |
| EditableWithVideo | L271 | ✅ | ⬜ |
| ReadOnlyWithVideo | L280 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Content Blocks/Word Block](src/components/Editor3/plugins/WordBlockPlugin.stories.jsx)

**Component:** `WordBlockPlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/WordBlockPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L262 | ✅ | ⬜ |
| EditableWithWordBlock | L280 | ✅ | ⬜ |
| ReadOnlyWithWordBlock | L300 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Workflow/Unit Completed](src/components/Editor3/plugins/UnitCompletedPlugin.stories.jsx)

**Component:** `UnitCompletedPlugin`
**Variants:** 2
**File:** `src/components/Editor3/plugins/UnitCompletedPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Interactive | L168 | ✅ | ⬜ |
| CompletedWithoutRetry | L221 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Formatting/Table](src/components/Editor3/plugins/TablePlugin.stories.jsx)

**Component:** `TablePlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/TablePlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L362 | ✅ | ⬜ |
| EditableWithTable | L371 | ✅ | ⬜ |
| ReadOnlyWithTable | L380 | ✅ | ⬜ |

#### ⚪ [✏️ Lesson Editor/Interactions/Search Highlight](src/components/Editor3/plugins/SearchHighlightPlugin.stories.jsx)

**Component:** `SearchHighlightPlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/SearchHighlightPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L41 | ⬜ | ⬜ |
| WithMultipleMatches | L98 | ⬜ | ⬜ |
| CaseInsensitive | L138 | ⬜ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Content Blocks/Quiz](src/components/Editor3/plugins/QuizPlugin.stories.jsx)

**Component:** `QuizPlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/QuizPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L267 | ✅ | ⬜ |
| EditableWithQuiz | L285 | ✅ | ⬜ |
| ReadOnlyWithQuiz | L305 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Media/Playlist](src/components/Editor3/plugins/PlaylistPlugin.stories.jsx)

**Component:** `PlaylistPlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/PlaylistPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L289 | ✅ | ⬜ |
| EditableWithPlaylist | L298 | ✅ | ⬜ |
| ReadOnlyWithPlaylist | L307 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Content Blocks/Meaning Association](src/components/Editor3/plugins/MeaningAssociationPlugin.stories.jsx)

**Component:** `MeaningAssociationPlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/MeaningAssociationPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L323 | ✅ | ⬜ |
| EditableWithExercise | L341 | ✅ | ⬜ |
| ReadOnlyWithExercise | L365 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Formatting/Link](src/components/Editor3/plugins/LinkPlugin.stories.jsx)

**Component:** `LinkPlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/LinkPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L289 | ✅ | ✅ |
| EditableWithLinks | L306 | ✅ | ⬜ |
| ReadOnlyWithLinks | L315 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Formatting/Layout](src/components/Editor3/plugins/LayoutPlugin.stories.jsx)

**Component:** `LayoutPlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/LayoutPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L297 | ✅ | ⬜ |
| EditableWithLayout | L315 | ✅ | ⬜ |
| ReadOnlyWithLayout | L336 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Media/Images](src/components/Editor3/plugins/ImagesPlugin.stories.jsx)

**Component:** `ImagesPlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/ImagesPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L265 | ✅ | ⬜ |
| EditableWithImage | L274 | ✅ | ⬜ |
| ReadOnlyWithImage | L283 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Formatting/Floating Link Editor](src/components/Editor3/plugins/FloatingLinkEditorPlugin.stories.jsx)

**Component:** `FloatingLinkEditorPlugin`
**Variants:** 2
**File:** `src/components/Editor3/plugins/FloatingLinkEditorPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L373 | ✅ | ✅ |
| EditableWithLinks | L390 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Interactions/Draggable Block](src/components/Editor3/plugins/DraggableBlockPlugin.stories.jsx)

**Component:** `DraggableBlockPlugin`
**Variants:** 2
**File:** `src/components/Editor3/plugins/DraggableBlockPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L234 | ✅ | ✅ |
| EditableWithDraggableBlocks | L253 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Interactions/Drag Drop Paste](src/components/Editor3/plugins/DragDropPastePlugin.stories.jsx)

**Component:** `DragDropPastePlugin`
**Variants:** 2
**File:** `src/components/Editor3/plugins/DragDropPastePlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L272 | ✅ | ✅ |
| EditableWithInstructions | L289 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Content Blocks/Custom Answer](src/components/Editor3/plugins/CustomAnswerPlugin.stories.jsx)

**Component:** `CustomAnswerPlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/CustomAnswerPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L258 | ✅ | ⬜ |
| EditableWithCustomAnswer | L267 | ✅ | ⬜ |
| ReadOnlyWithCustomAnswer | L276 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Content Blocks/Custom Answer (Audio & Drawing)](src/components/Editor3/plugins/CustomAnswerPlugin.audio-drawing.stories.jsx)

**Component:** `CustomAnswerPlugin`
**Variants:** 7
**File:** `src/components/Editor3/plugins/CustomAnswerPlugin.audio-drawing.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| AudioOnlyQuestion | L303 | ✅ | ✅ |
| DrawingOnlyQuestion | L351 | ✅ | ✅ |
| MultiModalQuestion | L406 | ✅ | ✅ |
| LanguagePronunciation | L450 | ⬜ | ✅ |
| FeatureDocumentation | L611 | ⬜ | ✅ |
| AnsweredAudioQuestion | L841 | ✅ | ✅ |
| AnsweredDrawingQuestion | L885 | ✅ | ✅ |

#### 🧪 [✏️ Lesson Editor/Content Blocks/Custom AI](src/components/Editor3/plugins/CustomAIPlugin.stories.tsx)

**Component:** `CustomAIPlugin`
**Variants:** 5
**File:** `src/components/Editor3/plugins/CustomAIPlugin.stories.tsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EmptyEditable | L309 | ✅ | ⬜ |
| WithQuestions | L319 | ✅ | ⬜ |
| StudentTextInput | L334 | ✅ | ⬜ |
| StudentMultiInput | L344 | ✅ | ⬜ |
| EmptyBlock | L354 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Formatting/Color Picker](src/components/Editor3/plugins/ColorPicker.stories.jsx)

**Component:** `ColorPicker`
**Variants:** 3
**File:** `src/components/Editor3/plugins/ColorPicker.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Standalone | L405 | ✅ | ⬜ |
| EditorIntegration | L412 | ✅ | ⬜ |
| EditorWithColorfulText | L419 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/AI Suggestions/Block Suggestion (AI Mode)](src/components/Editor3/plugins/BlockSuggestionPluginAI.stories.jsx)

**Component:** `BlockSuggestionPlugin`
**Variants:** 5
**File:** `src/components/Editor3/plugins/BlockSuggestionPluginAI.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| CompareAIvsRules | L239 | ✅ | ⬜ |
| AfterExplanation | L323 | ⬜ | ⬜ |
| ComplexLessonStructure | L466 | ⬜ | ⬜ |
| AfterQuiz | L553 | ⬜ | ⬜ |
| EmptyLesson | L565 | ⬜ | ⬜ |

#### 🧪 [✏️ Lesson Editor/AI Suggestions/Block Suggestion](src/components/Editor3/plugins/BlockSuggestionPlugin.stories.jsx)

**Component:** `BlockSuggestionPlugin`
**Variants:** 6
**File:** `src/components/Editor3/plugins/BlockSuggestionPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EmptyEditor | L204 | ✅ | ⬜ |
| SidebarAcceptReject | L218 | ✅ | ⬜ |
| AfterHeading | L272 | ✅ | ⬜ |
| ArrowDownPastCustomBlock | L286 | ✅ | ⬜ |
| AfterExplanation | L383 | ✅ | ⬜ |
| AfterQuiz | L473 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Interactions/Autocomplete](src/components/Editor3/plugins/AutocompletePlugin.stories.jsx)

**Component:** `AutocompletePlugin`
**Variants:** 2
**File:** `src/components/Editor3/plugins/AutocompletePlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L179 | ⬜ | ✅ |
| EditableWithInstructions | L191 | ✅ | ✅ |

#### 🧪 [✏️ Lesson Editor/Workflow/Auto Embed](src/components/Editor3/plugins/AutoEmbedPlugin.stories.jsx)

**Component:** `AutoEmbedPlugin`
**Variants:** 2
**File:** `src/components/Editor3/plugins/AutoEmbedPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L244 | ✅ | ✅ |
| EditableWithInstructions | L261 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Content Blocks/Answer](src/components/Editor3/plugins/AnswerPlugin.stories.jsx)

**Component:** `AnswerPlugin`
**Variants:** 3
**File:** `src/components/Editor3/plugins/AnswerPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EditableEmpty | L271 | ✅ | ⬜ |
| EditableWithAnswer | L288 | ✅ | ⬜ |
| ReadOnlyWithAnswer | L310 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Content Blocks/Answer (Audio & Drawing)](src/components/Editor3/plugins/AnswerPlugin.audio-drawing.stories.jsx)

**Component:** `AnswerPlugin`
**Variants:** 5
**File:** `src/components/Editor3/plugins/AnswerPlugin.audio-drawing.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| AudioPronunciation | L427 | ✅ | ✅ |
| DrawingVocabulary | L449 | ✅ | ✅ |
| MultiModalVocabulary | L471 | ✅ | ✅ |
| ListeningComprehension | L493 | ✅ | ✅ |
| DefinitionToDrawing | L515 | ✅ | ✅ |

#### 🧪 [✏️ Lesson Editor/AI Suggestions/Content Completion](src/components/Editor3/plugins/AIContentCompletionPlugin.stories.jsx)

**Component:** `AIContentCompletionPlugin`
**Variants:** 10
**File:** `src/components/Editor3/plugins/AIContentCompletionPlugin.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EmptyEditor | L193 | ✅ | ⬜ |
| AcceptWithTab | L208 | ✅ | ⬜ |
| PromptFromEmptyBlock | L248 | ✅ | ⬜ |
| CustomBlockGhostPreview | L285 | ✅ | ⬜ |
| YamlBlockGhostPreview | L333 | ✅ | ⬜ |
| ShortAutomaticCompletion | L367 | ✅ | ⬜ |
| PartialExplanation | L447 | ✅ | ⬜ |
| MidLesson | L549 | ✅ | ⬜ |
| StreamingDemo | L567 | ✅ | ⬜ |
| AIUnavailable | L600 | ✅ | ✅ |

#### 🧪 [✏️ Lesson Editor/Media/PDF Viewer](src/components/Editor3/components/PdfViewerComponent.stories.jsx)

**Component:** `PdfViewerComponent`
**Variants:** 5
**File:** `src/components/Editor3/components/PdfViewerComponent.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L48 | ⬜ | ⬜ |
| LongFilename | L57 | ⬜ | ⬜ |
| IntegratedPage | L67 | ✅ | ⬜ |
| NarrowPage | L122 | ⬜ | ⬜ |
| NarrowZoomInEditor | L131 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Media/Image](src/components/Editor3/components/ImageComponent.stories.jsx)

**Component:** `ImageComponent`
**Variants:** 3
**File:** `src/components/Editor3/components/ImageComponent.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| WithFileId | L50 | ✅ | ⬜ |
| WithSrcOnly | L76 | ✅ | ⬜ |
| PublishedPath | L101 | ✅ | ⬜ |

#### ⚪ [✏️ Lesson Editor/Editor Components](src/components/Editor3/components/EditorComponents.stories.jsx)

**Component:** `Unknown`
**Variants:** 18
**File:** `src/components/Editor3/components/EditorComponents.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| VisualizationRings | L334 | ⬜ | ⬜ |
| VisualizationSpikes | L338 | ⬜ | ⬜ |
| VisualizationCenterTop | L342 | ⬜ | ⬜ |
| AudioLevelIndicators | L346 | ⬜ | ⬜ |
| QuizDefault | L415 | ⬜ | ✅ |
| QuizMultipleChoice | L461 | ⬜ | ✅ |
| AnswerInput | L511 | ⬜ | ✅ |
| AnswerWithValue | L577 | ⬜ | ✅ |
| ImageDefault | L645 | ⬜ | ✅ |
| ImageWithCaption | L696 | ⬜ | ✅ |
| ImageSmall | L759 | ⬜ | ✅ |
| AudioPlayer | L812 | ⬜ | ✅ |
| AudioPlayerLongWhoosh | L854 | ⬜ | ✅ |
| AudioCompactRecorder | L895 | ⬜ | ✅ |
| AudioPlayerSFX | L915 | ⬜ | ✅ |
| VideoPlayerComponent | L954 | ⬜ | ✅ |
| VideoWithAudioRecording | L993 | ⬜ | ✅ |
| AudioMultipleTracks | L1035 | ⬜ | ✅ |

#### 🧪 [✏️ Lesson Editor/Configuration/Manager](src/components/Editor3/components/ConfigurationManager.stories.jsx)

**Component:** `ConfigurationManager`
**Variants:** 2
**File:** `src/components/Editor3/components/ConfigurationManager.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L49 | ✅ | ⬜ |
| WithFeaturedImage | L56 | ✅ | ⬜ |

#### ⚪ [✏️ Lesson Editor/Media/Audio Waveform Player](src/components/Editor3/components/AudioWaveformPlayer.stories.jsx)

**Component:** `AudioWaveformPlayer`
**Variants:** 12
**File:** `src/components/Editor3/components/AudioWaveformPlayer.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| WithWaveformData | L39 | ⬜ | ✅ |
| CompactPlayer | L56 | ⬜ | ✅ |
| WithPrompt | L73 | ⬜ | ✅ |
| WithAudioPrompt | L92 | ⬜ | ✅ |
| NoDuration | L111 | ⬜ | ✅ |
| VariousSizes | L126 | ⬜ | ⬜ |
| MultiplePlayersInList | L159 | ⬜ | ⬜ |
| NoAudioSource | L201 | ⬜ | ✅ |
| WithRecording | L213 | ⬜ | ✅ |
| RecordingWithCallback | L236 | ⬜ | ⬜ |
| RecordingOnly | L384 | ⬜ | ✅ |
| Documentation | L476 | ⬜ | ✅ |

#### 🧪 [✏️ Lesson Editor/Configuration/Assignment](src/components/Editor3/components/AssignmentConfiguration.stories.jsx)

**Component:** `AssignmentConfiguration`
**Variants:** 3
**File:** `src/components/Editor3/components/AssignmentConfiguration.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| WithExistingAssignment | L71 | ✅ | ⬜ |
| NoAssignments | L79 | ✅ | ⬜ |
| NoSections | L86 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/AI Suggestions/Content Suggestion](src/components/Editor3/components/AIContentSuggestion.stories.jsx)

**Component:** `AIContentSuggestion`
**Variants:** 3
**File:** `src/components/Editor3/components/AIContentSuggestion.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| WithSuggestion | L24 | ✅ | ⬜ |
| Loading | L38 | ✅ | ⬜ |
| ShortSuggestion | L51 | ✅ | ⬜ |

#### 🧪 [✏️ Lesson Editor/Nodes/File Metadata](src/components/Editor3/nodes/FileMetadataNode/FileMetadataComponent.stories.jsx)

**Component:** `FileMetadataComponent`
**Variants:** 4
**File:** `src/components/Editor3/nodes/FileMetadataNode/FileMetadataComponent.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| PdfWithParsedContent | L81 | ✅ | ⬜ |
| ImageFile | L95 | ✅ | ⬜ |
| WithSearch | L109 | ✅ | ⬜ |
| NoParsedContent | L124 | ✅ | ⬜ |

### Recording Studio

#### 🧪 [🎙️ Recording Studio/Recording Studio Modal](src/components/RecordingStudio3Modal.stories.jsx)

**Component:** `RecordingStudio3Modal`
**Variants:** 8
**File:** `src/components/RecordingStudio3Modal.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| WordPreset | L171 | ✅ | ⬜ |
| ConversationPreset | L209 | ✅ | ⬜ |
| QuestionPreset | L237 | ✅ | ⬜ |
| ConfirmationPreview | L273 | ⬜ | ⬜ |
| ReadOnly | L304 | ✅ | ⬜ |
| ConversationWithRecordedTakes | L332 | ✅ | ⬜ |
| Closed | L357 | ⬜ | ⬜ |
| Interactive | L370 | ⬜ | ⬜ |

#### 🧪 [🎙️ Recording Studio/Recording Studio](src/components/RecordingStudio3.stories.jsx)

**Component:** `RecordingStudio3`
**Variants:** 10
**File:** `src/components/RecordingStudio3.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| CoffeeShopDialogue | L394 | ✅ | ✅ |
| JapaneseVocabularyWord | L457 | ✅ | ✅ |
| QuizQuestionAudio | L525 | ✅ | ✅ |
| ComparingMultipleTakes | L586 | ✅ | ✅ |
| PreviewMode | L664 | ✅ | ✅ |
| StartFromScratch | L725 | ⬜ | ✅ |
| Interactive | L788 | ⬜ | ⬜ |
| WordPreset | L873 | ✅ | ✅ |
| ConversationPreset | L924 | ✅ | ✅ |
| QuestionPreset | L962 | ✅ | ✅ |

#### 🧪 [🎙️ Recording Studio/Screenplay Editor](src/components/RecordingStudio3/ScreenplayEditor.stories.tsx)

**Component:** `ScreenplayEditor`
**Variants:** 4
**File:** `src/components/RecordingStudio3/ScreenplayEditor.stories.tsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| WithContent | L71 | ✅ | ⬜ |
| Empty | L94 | ⬜ | ⬜ |
| AIGenerating | L105 | ⬜ | ✅ |
| ReadOnly | L123 | ⬜ | ✅ |

#### 🧪 [🎙️ Recording Studio/Horizontal Timeline](src/components/RecordingStudio3/HorizontalTimeline.stories.tsx)

**Component:** `HorizontalTimeline`
**Variants:** 4
**File:** `src/components/RecordingStudio3/HorizontalTimeline.stories.tsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| TwoSpeakers | L185 | ✅ | ⬜ |
| ThreeSpeakers | L211 | ⬜ | ⬜ |
| EmptyTimeline | L226 | ⬜ | ⬜ |
| RecordingState | L241 | ⬜ | ✅ |

### UI Components

#### 🧪 [🧩 UI Components/Sortable Answers](src/components/SortableAnswers.stories.jsx)

**Component:** `SortableAnswers`
**Variants:** 3
**File:** `src/components/SortableAnswers.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L20 | ✅ | ⬜ |
| SingleAnswer | L55 | ✅ | ⬜ |
| ManyAnswers | L72 | ✅ | ⬜ |

#### 🧪 [🧩 UI Components/Section Assigner](src/components/SectionAssigner.stories.jsx)

**Component:** `SectionAssigner`
**Variants:** 3
**File:** `src/components/SectionAssigner.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L64 | ✅ | ⬜ |
| Closed | L81 | ⬜ | ⬜ |
| NoSections | L89 | ⬜ | ⬜ |

#### 🧪 [🧩 UI Components/Safe Hydrate](src/components/SafeHydrate.stories.jsx)

**Component:** `SafeHydrate`
**Variants:** 2
**File:** `src/components/SafeHydrate.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L13 | ✅ | ⬜ |
| WithComplexContent | L34 | ✅ | ⬜ |

#### 🧪 [🧩 UI Components/Question Block](src/components/QuestionBlock.stories.jsx)

**Component:** `QuestionBlock`
**Variants:** 3
**File:** `src/components/QuestionBlock.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| MultipleChoice | L47 | ✅ | ⬜ |
| TrueFalse | L70 | ⬜ | ⬜ |
| ManyAnswers | L79 | ⬜ | ⬜ |

#### 🧪 [🧩 UI Components/Permission Error Overlay](src/components/PermissionErrorOverlay.stories.jsx)

**Component:** `PermissionErrorOverlay`
**Variants:** 6
**File:** `src/components/PermissionErrorOverlay.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| UnitPermissionError | L30 | ✅ | ⬜ |
| CustomMessage | L44 | ✅ | ⬜ |
| SectionPermissionError | L60 | ✅ | ⬜ |
| AssignmentPermissionError | L75 | ✅ | ⬜ |
| ClosedState | L90 | ✅ | ⬜ |
| Interactive | L104 | ⬜ | ⬜ |

#### 🧪 [🧩 UI Components/Moderation Panel](src/components/ModerationPanel.stories.jsx)

**Component:** `ModerationPanel`
**Variants:** 8
**File:** `src/components/ModerationPanel.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| SingleCategoryFlagged | L104 | ✅ | ✅ |
| MultipleCategoriesFlagged | L123 | ✅ | ✅ |
| LowConfidenceFlag | L142 | ✅ | ✅ |
| ApprovedContent | L161 | ✅ | ✅ |
| UncheckedContent | L180 | ✅ | ✅ |
| CustomTitle | L199 | ✅ | ✅ |
| InstructorReviewWorkflow | L219 | ⬜ | ⬜ |
| MalformedFlags | L247 | ⬜ | ⬜ |

#### 🧪 [🧩 UI Components/Moderation Badge](src/components/ModerationBadge.stories.jsx)

**Component:** `ModerationBadge`
**Variants:** 8
**File:** `src/components/ModerationBadge.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| ApprovedContent | L85 | ✅ | ✅ |
| ApprovedWithDetails | L103 | ✅ | ✅ |
| FlaggedSingleCategory | L121 | ✅ | ✅ |
| FlaggedWithDetails | L138 | ✅ | ✅ |
| FlaggedMultipleCategories | L155 | ✅ | ✅ |
| UncheckedContent | L172 | ✅ | ✅ |
| IconOnly | L192 | ⬜ | ⬜ |
| InContentList | L221 | ⬜ | ⬜ |

#### 🧪 [🧩 UI Components/Global Chat Drawer](src/components/GlobalChatDrawer.stories.jsx)

**Component:** `GlobalChatDrawer`
**Variants:** 3
**File:** `src/components/GlobalChatDrawer.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Closed | L22 | ✅ | ⬜ |
| Open | L29 | ✅ | ⬜ |
| NarrowWidth | L56 | ✅ | ⬜ |

#### 🧪 [🧩 UI Components/Global Chat Button](src/components/GlobalChatButton.stories.jsx)

**Component:** `GlobalChatButton`
**Variants:** 4
**File:** `src/components/GlobalChatButton.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L13 | ✅ | ⬜ |
| WithUnreadBadge | L21 | ✅ | ⬜ |
| ManyUnread | L32 | ✅ | ⬜ |
| Hidden | L42 | ✅ | ⬜ |

#### 🧪 [🧩 UI Components/Meaning Association Exercise](src/components/MeaningAssociationExercise/MeaningAssociation.stories.jsx)

**Component:** `Unknown`
**Variants:** 9
**File:** `src/components/MeaningAssociationExercise/MeaningAssociation.stories.jsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| EasyExercise | L108 | ✅ | ⬜ |
| EasyExerciseCompleted | L138 | ⬜ | ⬜ |
| HardExercise | L226 | ✅ | ⬜ |
| HardExerciseCompleted | L262 | ⬜ | ⬜ |
| LearnExercise | L350 | ✅ | ⬜ |
| LearnExerciseCompleted | L383 | ⬜ | ⬜ |
| CompletionScreenLearn | L471 | ✅ | ✅ |
| CompletionScreenEasy | L518 | ✅ | ✅ |
| CompletionScreenHard | L564 | ✅ | ✅ |

### Workbook

#### 🧪 [📓 Workbook/Progress](src/components/Workbook/WorkbookProgress.stories.tsx)

**Component:** `WorkbookProgress`
**Variants:** 6
**File:** `src/components/Workbook/WorkbookProgress.stories.tsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L40 | ✅ | ⬜ |
| Compact | L47 | ✅ | ⬜ |
| Detailed | L56 | ✅ | ⬜ |
| Complete | L66 | ✅ | ⬜ |
| JustStarted | L82 | ✅ | ⬜ |
| Disabled | L98 | ✅ | ⬜ |

#### 🧪 [📓 Workbook/Tutor Presence Banner](src/components/Workbook/TutorPresenceBanner.stories.tsx)

**Component:** `TutorPresenceBanner`
**Variants:** 4
**File:** `src/components/Workbook/TutorPresenceBanner.stories.tsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| TwoTutors | L39 | ✅ | ⬜ |
| SingleTutor | L49 | ✅ | ⬜ |
| NoTutors | L68 | ✅ | ⬜ |
| Disabled | L87 | ✅ | ⬜ |

#### 🧪 [📓 Workbook/Tutor Cursor Overlay](src/components/Workbook/TutorCursorOverlay.stories.tsx)

**Component:** `TutorCursorOverlay`
**Variants:** 2
**File:** `src/components/Workbook/TutorCursorOverlay.stories.tsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| NoTutors | L44 | ✅ | ⬜ |
| Disabled | L51 | ✅ | ⬜ |

#### 🧪 [📓 Workbook/Connection Status](src/components/Workbook/ConnectionStatus.stories.tsx)

**Component:** `ConnectionStatus`
**Variants:** 6
**File:** `src/components/Workbook/ConnectionStatus.stories.tsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Connected | L36 | ✅ | ⬜ |
| ConnectedMedium | L43 | ✅ | ⬜ |
| NoLabel | L51 | ✅ | ⬜ |
| Offline | L59 | ✅ | ⬜ |
| Syncing | L71 | ✅ | ⬜ |
| Disabled | L82 | ✅ | ⬜ |

#### 🧪 [📓 Workbook/AI Feedback Snackbar](src/components/Workbook/AIFeedbackSnackbar.stories.tsx)

**Component:** `AIFeedbackSnackbar`
**Variants:** 2
**File:** `src/components/Workbook/AIFeedbackSnackbar.stories.tsx`

| Variant | Line | Play Function | Parameters |
|---------|------|---------------|------------|
| Default | L63 | ✅ | ⬜ |
| WithProvider | L74 | ✅ | ⬜ |


## Priority Components for Interaction Testing

Based on the automation plan, these components should receive interaction tests:

- [ ] ChatSidebar
- [ ] Editor
- [ ] Workbook
- [ ] Section Detail
- [ ] File Manager
- [ ] Unit List
- [ ] Grade View
- [ ] Assignment Manager
- [ ] Question Bank
- [ ] Dictionary Editor
- [ ] Recording Studio
- [ ] PDF Viewer
- [ ] Vocabulary Review
- [ ] Quiz Block
- [ ] Meaning Association
- [ ] Answer Block
- [ ] Custom Answer Block
- [ ] Main Toolbar
- [ ] Section Assigner

---

*Generated by .github/skills/storybook-audit/scripts/generate-story-inventory.ts*
