/**
 * Fields every Lambda mutation on a File or Document must return.
 *
 * AppSync builds each subscription message from the mutation's own response:
 * a field the mutation does not select reaches subscribers as null. The
 * browser's live file and document lists (FilesContext) subscribe to the
 * fields below, and some are required (a File's identityId and path, a
 * Document's filename, s3Key and timestamps). A message missing one fails, so
 * the browser never hears about the change: a document stuck on "Queued for
 * analysis" after it finished, or a new PDF without its thumbnail.
 *
 * Keep these in step with the selection sets in src/context/fileContext.jsx;
 * test/unit/subscriptionFields.test.ts checks that they match.
 */

export const FILE_SUBSCRIPTION_FIELDS = /* GraphQL */ `
  id
  owner
  identityId
  name
  description
  prompt
  model
  variant
  mimeType
  level
  path
  size
  duration
  generated
  hex
  byHex
  thumbnail
  documentID
  embedding { model dimensions version wordCount pageCount }
  hlsUrl
  transcodeStatus
  mediaConvertJobId
  _version
  _lastChangedAt
  _deleted
  createdAt
  updatedAt
`;

export const DOCUMENT_SUBSCRIPTION_FIELDS = /* GraphQL */ `
  id
  owner
  identityId
  learner
  sectionID
  readableGroups
  writableGroups
  filename
  s3Key
  status
  metadata
  textExtractedAt
  pageCount
  fileSize
  mimeType
  sourceFormat
  uploadedAt
  resumeState { lastProcessedPage accumulatedPages totalPages }
  _version
  _lastChangedAt
  _deleted
  createdAt
  updatedAt
`;
