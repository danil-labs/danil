export { type SignalTone, type TaskActivity, type TaskState, SIGNAL_DOT_SIZE, TASK_STATES, markedState, rolledOutcome, taskSignalTone, taskPriority, topState } from "./taskState.ts";
export { type StatusLabel, STATUS_LABELS, WORK_STATUS_LABELS } from "./labels.ts";
export { type IconShape, type LucideName, LUCIDE, STATUS_ICONS } from "./statusIcons.ts";
export { type ThemeTokens, CSS_SOURCE, CSS_THEME_BLOCKS, THEMES } from "./tokens.ts";
export { type RadiusStep, type TextStep, CHANNEL_COLORS, RADIUS, TEXT, TEXT_STEPS } from "./scale.ts";
export { FOLDER_PALETTE, folderColor } from "./lib/folderColor.ts";
export { carpetaFaltanteEnDisco } from "./lib/model.ts";
export { type Plural, type Word, type WordKey, WORDS, word } from "./words.ts";
export { type WebLayout, MOBILE_WEB_DIR, PHONE_QUERY, WEB_LAYOUT_KEY, chosenWebLayout } from "./lib/webLayout.ts";
export {
  AUTH_STORAGE_PREFIX,
  LEGACY_AUTH_STORAGE_PREFIX,
  legacyStorageKey,
  readCompatStorage,
  writeCompatStorage,
  removeCompatStorage,
  readCompatAsyncStorage,
  writeCompatAsyncStorage,
  removeCompatAsyncStorage,
  type SyncStorageReader,
  type SyncStorage,
  type AsyncStorage,
} from "./lib/legacyCompat.ts";
export { ASTRO_BODIES, ASTRO_COLORS, ASTRO_SHAPES, astroBody, astroColors, isAstroBody, type AstroBody, type AstroNode } from "./astro.ts";
export { type AgentFaceArt, type AgentFaceId, type AgentFaceShape, AGENT_FACES, agentFaceInk, agentFaceMotion, agentMosaicCells, agentMosaicId, ensureAgentMosaic } from "./agentFaces.ts";
export { type AgentMark, type AgentMarkId, type MarkPath, AGENT_MARKS, GEMINI_SPOTS, agentMarkId } from "./agentMarks.ts";
export { type ToolMark, type ToolMarkId, type ToolMarkPath, TOOL_LABELS, commandMarkId, commandName, toolLabel, toolMarkId, toolMonogram } from "./toolMarkNames.ts";

export { astroMotion, astroBlink } from "./astroMotion.ts";
export { AGENT_ICONS, agentIcon, agentIconId, isAgentFace, type AgentIconId } from "./agentIcons.ts";
export {
  DEFAULT_PROJECT_COLOR,
  DEFAULT_PROJECT_ICON,
  PROJECT_COLOR_PALETTE,
  PROJECT_ICON_IDS,
  PROJECT_ICON_IMAGE_ACCEPT,
  PROJECT_ICON_IMAGE_MAX_BYTES,
  PROJECT_ICON_IMAGE_SIZE,
  base64DecodedBytes,
  filterFoldersByQuery,
  isProjectColorHex,
  isProjectIconId,
  isValidProjectIconImage,
  normalizeProjectColor,
  normalizeProjectIcon,
  normalizeProjectIconImage,
  projectColorTint,
  squareCropRect,
  type ProjectColorHex,
  type ProjectIconId,
  type SearchableFolderItem,
} from "./projectIcons.ts";
export { DANIL_WORDMARK, DANIL_WORDMARK_RATIO } from "./entry.ts";
export { ACCESS_CONTACT, accessMailto } from "./lib/contact.ts";
export { type StorageAlert, type StorageLevel, type StorageNotice, DISK_FULL, DISK_FULL_KEY, STORAGE_LEVELS, STORAGE_NOTICE_KEYS, disksOf, isDiskFull, keepDismissed, parseStorageAlert, sameStorageAlert, storageAlertOf, storageNotice, withStorageAlert, worstStorage } from "./lib/disk-space.ts";
export {
  ACTION_LABEL_KEY,
  CLASS_FALLBACK_MESSAGE_KEY,
  CONTRACT_STATUS_ACTIONS,
  STATUS_CATALOG,
  STATUS_CLASSES,
  type AutoRetry,
  type ContractStatusAction,
  type FormattedMachineFailure,
  type MachineFailureAction,
  type MachineFailureContext,
  type MachineFailureTone,
  type MachineFailureView,
  type MachineLifecycleKind,
  type PhraseLookup,
  type Status,
  type StatusAction,
  type StatusClass,
  type StatusContext,
  type StatusEntry,
  type StatusPhrase,
  type StatusPresentation,
  type TurnFailureInput,
  classifyMachineFailure,
  codeOf,
  extractDiagnostic,
  extractMachineErrorCode,
  formatQuotaResume,
  formatQuotaTime,
  formatStatusPhrase,
  isCalmStatus,
  isInterruptionText,
  plainSentence,
  isMachineReachable,
  isMachineTransportError,
  isRefusedBeforeSend,
  isStatusClass,
  machineFailureView,
  normalizeStatusAction,
  resumeFailureCode,
  statusOf,
  statusOfTurn,
  statusPresentation,
} from "./lib/machine-status.ts";
