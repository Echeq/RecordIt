/**
 * Public surface of the companion server for reuse by scripts and tests.
 *
 * Deliberately does not import main.ts, so importing this module never binds
 * a port.
 */

export {
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENAI_TRANSCRIBE_MODEL,
  DEFAULT_PORT,
  SETTINGS_TOKEN_ALPHABET,
  SETTINGS_TOKEN_LENGTH,
  generateSettingsToken,
  loadConfig,
  type ServerConfig,
  type ServerEnv,
  type SettingsTokenSource,
} from "./config";
export {
  createCredentialStore,
  type CredentialDefaults,
  type CredentialSource,
  type CredentialStore,
  type CredentialUpdate,
  type PublicCredentials,
  type RuntimeCredentials,
} from "./credentials";
export {
  handleStudyPack,
  handleStudyPackMerge,
  handleTranslate,
  type HandlerDeps,
  type HandlerResult,
  type ServerMode,
} from "./handlers";
export {
  ApiError,
  citedSegmentIds,
  containsForbiddenAudioField,
  errorBody,
  validateStudyPackBody,
  validateStudyPackMergeBody,
  validateTranslateBody,
  type ApiErrorBody,
  type SourceLang,
  type StudyPackMergeRequestBody,
  type StudyPackRequestBody,
  type StudyPackSessionInput,
  type StudyPackSegmentInput,
  type TargetLang,
  type TranslateRequestBody,
  type TranslateSegmentInput,
  type TranslationItem,
} from "./contracts";
export {
  stubStudyPack,
  stubTranslate,
} from "./stub";
export {
  OpenAiProvider,
  createSilentWav,
  type CredentialTestResult,
  type CredentialTestTarget,
  type Provider,
} from "./provider";
