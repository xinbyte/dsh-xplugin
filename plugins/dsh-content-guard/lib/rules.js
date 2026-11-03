export const CONFIDENCE_LABELS = {
  high: { zh: '高置信', en: 'high confidence' },
  medium: { zh: '中置信', en: 'medium confidence' },
  low: { zh: '低置信', en: 'low confidence' },
};

export const SENSITIVITY_LEVELS = ['strict', 'standard', 'relaxed'];

export const SENSITIVITY_PRESETS = {
  strict: ['high', 'medium', 'low'],
  standard: ['high', 'medium'],
  relaxed: ['high'],
};

export const RULE_META = {
  'private-key-pem': {
    category: 'private-key',
    confidence: 'high',
    scopes: ['text'],
    contentRequired: false,
    label: { zh: '私钥材料', en: 'private key material' },
  },
  'file-content-private-key': {
    category: 'private-key',
    confidence: 'high',
    scopes: ['file-content'],
    contentRequired: false,
    label: { zh: '私钥材料（附件）', en: 'private key material (file)' },
  },
  'api-token-formats': {
    category: 'secret',
    confidence: 'high',
    scopes: ['text', 'file-content'],
    contentRequired: false,
    label: { zh: 'API token', en: 'API token' },
  },
  'sensitive-file-name': {
    category: 'filename',
    confidence: 'high',
    scopes: ['file-name'],
    contentRequired: false,
    label: { zh: '敏感文件名', en: 'sensitive file name' },
  },
  'key-material-read': {
    category: 'private-key',
    confidence: 'medium',
    scopes: ['text'],
    contentRequired: false,
    label: { zh: '私钥读取操作', en: 'private key read' },
  },
  'secret-assignment': {
    category: 'secret',
    confidence: 'medium',
    scopes: ['text', 'file-content'],
    contentRequired: false,
    label: { zh: '密钥/口令赋值', en: 'secret assignment' },
  },
  'uri-embedded-credentials': {
    category: 'secret',
    confidence: 'medium',
    scopes: ['text'],
    contentRequired: false,
    label: { zh: 'URL 内嵌凭证', en: 'URL-embedded credentials' },
  },
  'file-content-secret': {
    category: 'secret',
    confidence: 'medium',
    scopes: ['file-content'],
    contentRequired: false,
    label: { zh: '密钥凭证（附件）', en: 'secret credential (file)' },
  },
  'likely-key-file-name': {
    category: 'filename',
    confidence: 'medium',
    scopes: ['file-name'],
    contentRequired: true,
    label: { zh: '疑似密钥文件名', en: 'likely key file name' },
  },
  'key-material-copy': {
    category: 'private-key',
    confidence: 'low',
    scopes: ['text'],
    contentRequired: false,
    label: { zh: '私钥复制操作', en: 'private key copy' },
  },
  'fixed-string': {
    category: 'custom',
    confidence: 'high',
    scopes: ['text', 'file-content'],
    contentRequired: false,
    label: { zh: '固定字符串', en: 'fixed string' },
  },
  'custom-pattern': {
    category: 'custom',
    confidence: 'high',
    scopes: ['text'],
    contentRequired: false,
    label: { zh: '自定义正则', en: 'custom pattern' },
  },
};

export const RULE_ORDER = [
  'private-key-pem',
  'file-content-private-key',
  'api-token-formats',
  'sensitive-file-name',
  'key-material-read',
  'secret-assignment',
  'uri-embedded-credentials',
  'file-content-secret',
  'likely-key-file-name',
  'key-material-copy',
  'fixed-string',
  'custom-pattern',
];

export const TEXT_RULE_ORDER = [
  'private-key-pem',
  'key-material-read',
  'secret-assignment',
  'api-token-formats',
  'uri-embedded-credentials',
  'key-material-copy',
  'fixed-string',
  'custom-pattern',
];

export const FILE_RULE_ORDER = [
  'file-content-private-key',
  'api-token-formats',
  'file-content-secret',
  'fixed-string',
];

export const FILE_NAME_RULE_ORDER = ['sensitive-file-name', 'likely-key-file-name'];

export const DEFAULT_SCAN_ROLES = ['user', 'tool', 'assistant'];

export const ALLOWED_SCAN_ROLES = ['user', 'tool', 'assistant', 'developer'];

export const SENSITIVE_FILE_NAME_GLOBS = [
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  '*.ppk',
  '*.p12',
  '*.pfx',
  '*.kdbx',
  'wallet.dat',
  '.netrc',
  '.pgpass',
];

export const LIKELY_KEY_FILE_NAME_GLOBS = [
  '*.pem',
  '*.key',
  '.env',
  '.env.*',
  'credentials*',
  '*.keystore',
  '*.jks',
];

export const PUBLIC_FILE_NAME_EXCLUDES = [
  '*.pub',
  '*.crt',
  '*.cer',
  '*.example',
  '*.sample',
  '*.template',
  '*.dist',
  '*.md',
];

export const AUXILIARY_PURPOSES = ['compaction', 'session-title'];

export const PLACEHOLDER_HINTS = [
  'example',
  'sample',
  'dummy',
  'fake',
  'test',
  'xxx',
  'your-',
  'your_',
  'placeholder',
  'redacted',
  'replace',
  'changeme',
  'change-me',
  'todo',
  'fixme',
];

export const PEM_BODY_WINDOW = 200;

export const PEM_MIN_BASE64 = 128;

export const PEM_BODY_SCAN_LIMIT = 65536;

export const MIN_SECRET_VALUE_LENGTH = 12;

export const MIN_URI_PASSWORD_LENGTH = 8;

export const ENTROPY_THRESHOLDS = {
  token: 3.2,
  assignment: 2.2,
  assignmentShort: 3.0,
  assignmentShortLength: 16,
};

export const EXCERPT_LIMITS = {
  excerptChars: { min: 32, max: 1000, default: 120 },
  maxHighlightChars: { min: 40, max: 2000, default: 200 },
  maxPromptFindings: { min: 1, max: 20, default: 5 },
};

export const MATCHED_OPEN = '⟦';
export const MATCHED_CLOSE = '⟧';

export const READ_COMMAND_TOKENS = [
  'cat',
  'tac',
  'head',
  'tail',
  'less',
  'more',
  'most',
  'strings',
  'xxd',
  'od',
  'hexdump',
  'base64',
  'openssl',
];

export const OPENSSL_KEY_SUBCOMMANDS = ['rsa', 'pkey', 'ec', 'dsa', 'pkcs12', 'pkcs8'];

export const COPY_COMMAND_TOKENS = ['cp', 'mv', 'tar', 'zip', 'rsync', 'scp', 'install'];

export const COMMAND_WRAPPER_TOKENS = [
  'sudo',
  'doas',
  'env',
  'command',
  'exec',
  'nohup',
  'time',
  'nice',
  'timeout',
];

export const WRAPPER_FLAGS_WITH_VALUE = [
  '-u',
  '-g',
  '-p',
  '-C',
  '-h',
  '-r',
  '-t',
  '-U',
  '-D',
  '--user',
  '--group',
  '--prompt',
  '--chdir',
  '--host',
  '--role',
];

export const PRIVATE_KEY_BASENAMES = ['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'];

export const KEY_PATH_EXTENSIONS = ['pem', 'key', 'ppk', 'p12', 'pfx', 'kdbx'];

export const KEY_PATH_EXCLUDED_SUFFIXES = ['.pub', '.crt', '.cer'];

export const KEY_PATH_EXCLUDED_BASENAMES = ['authorized_keys', 'known_hosts'];

export const REFERENCE_VALUE_PATTERN_SOURCE = [
  String.raw`^process\.env\.[A-Za-z_$][\w$]*(?:\.[\w$]+)*$`,
  String.raw`^os\.environ(?:\[[^\]]*\]|\.[A-Za-z_]\w*)$`,
  String.raw`^\$[A-Za-z_]\w*$`,
  String.raw`^\$\{[^}]+\}$`,
  String.raw`^\{\{[^}]+\}\}$`,
  String.raw`^(?:getenv|getEnvironmentVariable)\s*\(.*\)$`,
  String.raw`^[A-Za-z_$][\w$.]*\s*\(.*\)$`,
  String.raw`^(?:config|vault|secrets|settings|env|ctx|process|this|self|window|globalThis)\.[A-Za-z_$][\w$.]*$`,
  String.raw`^[A-Z][A-Z0-9_]{2,}$`,
  String.raw`^<[^>]*>$`,
];

export const PATTERN_SOURCE = {

  pemPrivateKeyHeader: String.raw`-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----`,

  secretAssignment: String.raw`(?<![A-Za-z0-9])(?:password|passwd|pwd|secret|token|client[_-]?secret|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credentials?|auth[_-]?token|secret[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|signing[_-]?key|encryption[_-]?key)(?![A-Za-z0-9])["']?[ \t]*[:=][ \t]*(?:"([^"\r\n]{12,})"|'([^'\r\n]{12,})'|([^\s"',;]{12,}))`,

  apiToken: String.raw`(?<![A-Za-z0-9_])(?:sk-[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})`,

  uriEmbeddedCredentials: String.raw`https?:\/\/[^\s\/:@]+:([^\s\/@]+)@[^\s\/]+`,
};

export const ROLE_LABELS = {
  user: { zh: '用户消息', en: 'user message' },
  tool: { zh: '工具结果', en: 'tool result' },
  assistant: { zh: '助手消息', en: 'assistant message' },
  developer: { zh: '开发者消息', en: 'developer message' },
  system: { zh: '系统提示', en: 'system prompt' },
};

export const REASON_HEADER = {
  zh: '【内容审查】检测到可能外传的敏感内容，等待授权',
  en: '[Content guard] Potentially sensitive outbound content detected; approval required',
};

export const DEFAULT_SETTINGS = {
  enabled: true,
  mode: 'ask',

  timeoutMs: 300000,
  remember: 'session',
  sensitivity: 'standard',
  ruleOverrides: {},
  showMatchedContent: 'popup',
  excerptChars: 120,
  maxHighlightChars: 200,
  maxPromptFindings: 5,
  scanRoles: DEFAULT_SCAN_ROLES,
  scanSystem: false,
  scanReasoning: false,
  scanToolCallArguments: false,
  scanFileContents: true,
  maxFileScanBytes: 65536,
  skipAuxiliaryCalls: false,
  blockedStrings: [],
  blockedPatterns: [],
  allowedPatterns: [],
  allowedStrings: [],
  extraFileNames: [],
  disableDefaultFileNames: false,
  disabledRules: [],
  failClosedOnError: true,
  locale: 'zh',
};
