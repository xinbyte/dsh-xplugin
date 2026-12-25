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
    scopes: ['text', 'file-content'],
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
    scopes: ['text', 'file-content'],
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
  'uri-embedded-credentials',
  'file-content-secret',
  'fixed-string',
  'custom-pattern',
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

export const STRONG_PLACEHOLDER_HINTS = [
  'example',
  'sample',
  'dummy',
  'your-',
  'your_',
  'yourkey',
  'placeholder',
  'redacted',
  'replace',
  'changeme',
  'change-me',
  'change_me',
  'notreal',
  'not-real',
  'not_real',
  'notareal',
  'synthetic',
  'fixture',
  'localhost',
  'password',
  'passwd',
  'passphrase',
  'apikey',
  'api-key',
  'api_key',
  'credential',
  'undefined',
];

export const BOUNDARY_PLACEHOLDER_HINTS = [
  'fake',
  'test',
  'demo',
  'xxx',
  'todo',
  'fixme',
  'mock',
  'stub',
  'pwd',
  'secret',
  'token',
  'insert',
  'here',
  'null',
  'none',
];

export const PLACEHOLDER_HINTS = [...STRONG_PLACEHOLDER_HINTS, ...BOUNDARY_PLACEHOLDER_HINTS];

export const PEM_BODY_HINTS = ['synthetic', 'fixture', 'notareal', 'not-a-real', 'placeholder', 'example', 'dummy'];

export const PEM_BODY_WINDOW = 200;

export const PEM_MIN_BASE64 = 128;

export const PEM_BODY_SCAN_LIMIT = 65536;

export const PEM_HEADER_LINE_LIMIT = 16;

export const PEM_HEADER_CHAR_LIMIT = 1024;

export const BASE64_PEM_PREFIXES = ['LS0tLS1CRUdJTi', '0tLS0tQkVHSU4g', 'tLS0tLUJFR0lOI'];

export const BASE64_PEM_MIN_LENGTH = 180;

export const TOKEN_PLACEHOLDER_HINTS = [
  'example',
  'sample',
  'dummy',
  'fake',
  'placeholder',
  'redacted',
  'replace',
  'changeme',
  'notreal',
  'synthetic',
  'fixture',
  'xxxxxx',
  'yourkey',
];

export const JWT_ALLOWED_ALGS = [
  'HS256', 'HS384', 'HS512',
  'RS256', 'RS384', 'RS512',
  'ES256', 'ES256K', 'ES384', 'ES512',
  'PS256', 'PS384', 'PS512',
  'EdDSA',
];

export const MIN_SECRET_VALUE_LENGTH = 12;

export const MAX_SECRET_VALUE_LENGTH = 256;

export const MIN_URI_PASSWORD_LENGTH = 8;

export const ENTROPY_THRESHOLDS = {
  token: 3.2,
  assignment: 2.8,
  assignmentShort: 3.0,
  assignmentShortLength: 20,
  assignmentUnquoted: 3.2,
  uriPassword: 2.8,
  pemBody: 4.0,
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

export const INTERPRETER_READ_COMMANDS = [
  'python',
  'python3',
  'node',
  'perl',
  'ruby',
  'awk',
  'gawk',
  'mawk',
  'sed',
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
  String.raw`^process\.env(?:\.[A-Za-z_$][\w$]*|\[[^\]]+\])(?:\.[\w$]+)*$`,
  String.raw`^import\.meta\.env(?:\.[A-Za-z_$][\w$]*|\[[^\]]+\])$`,
  String.raw`^os\.environ(?:\[[^\]]*\]|\.[A-Za-z_]\w*)$`,
  String.raw`^(?:os\.)?(?:getenv|getEnvironmentVariable)\s*\(.*\)$`,
  String.raw`^(?:Deno|Bun)\.env(?:\.get\s*\(.*\)|\.[A-Za-z_]\w*)$`,
  String.raw`^\$[A-Za-z_]\w*$`,
  String.raw`^\$\{[^}]+\}$`,
  String.raw`^\{\{[^}]+\}\}$`,
  String.raw`^%[A-Za-z_]\w*%$`,
  String.raw`^<[^>]*>$`,
  String.raw`^\*{3,}$`,
  String.raw`^[A-Za-z_$][\w$.]*\s*\(.*\)$`,
  String.raw`^(?:config|options|opts|vault|secrets|settings|env|ctx|context|this|self|window|globalThis|props|state)\.[A-Za-z_$][\w$.]*(?:\(.*\)|\[[^\]]*\])?$`,
  String.raw`^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$`,
  String.raw`^[A-Z][A-Z0-9_]{2,}$`,
];

export const DEFAULT_ALLOWLIST_PATTERN_SOURCE = [
  String.raw`^(?:true|false|yes|no|on|off|auto|default|none|null|nil|undefined|string|number|boolean)$`,
  String.raw`^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$`,
  String.raw`^[a-z]+(?:[A-Z][a-z0-9]*)+$`,
  String.raw`^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+$`,
  String.raw`^[A-Za-z]+(?:[ _-][A-Za-z]+)+$`,
  String.raw`^[a-z]+$`,
  String.raw`^eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.eyJzdWIiOiIxMjM0NTY3ODkwIn0\.`,
  String.raw`^(?:https?|ftp|ssh|git|redis|amqp|postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/`,
  String.raw`^(?:\.{0,2}[\\/]|[A-Za-z]:[\\/])`,
  String.raw`(?:^|[-_.])(?:example|sample|dummy|fake|demo|test|placeholder|redacted|changeme)(?:$|[-_.])`,
];

export const KNOWN_EXAMPLE_TOKENS = [
  'AKIAIOSFODNN7EXAMPLE',
  'AKIAI44QH8DHBEXAMPLE',
  'ASIAIOSFODNN7EXAMPLE',
  'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
];

export const URI_HOST_ALLOWLIST = [
  String.raw`^(?:example\.(?:com|org|net|edu)|host|localhost|127\.0\.0\.1|0\.0\.0\.0)$`,
];

export const PATTERN_SOURCE = {

  pemPrivateKeyHeader: String.raw`-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----`,

  secretAssignment: String.raw`(?<![A-Za-z0-9])(?:password|passwd|passphrase|pwd|secret|token|client[_-]?secret|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credentials?|auth[_-]?token|secret[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|signing[_-]?key|encryption[_-]?key|master[_-]?key|service[_-]?key|account[_-]?key)(?![A-Za-z0-9])["']?[ \t]*[:=][ \t]*(?:"([^"\r\n]{12,})"|'([^'\r\n]{12,})'|([^\s"',;]{12,}))`,

  uriEmbeddedCredentials: String.raw`(?:https?|postgres(?:ql)?|mysql|mariadb|rediss?|mongodb(?:\+srv)?|amqps?|s?ftp|ldaps?|socks5h?):\/\/[^\s\/:@]+:([^\s\/@]+)@([^\s\/]+)`,
};

export const TOKEN_DETECTORS = [
  {
    id: 'aws-access-key',
    label: { zh: 'AWS 访问密钥', en: 'AWS access key' },
    pattern: String.raw`(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AIPA|ANPA|ANVA|AROA|ASCA)[A-Z0-9]{16}(?![A-Za-z0-9])`,
    validate: 'aws-access-key',
  },
  {
    id: 'aws-secret-key',
    label: { zh: 'AWS 密钥', en: 'AWS secret key' },
    pattern: String.raw`(?:aws_secret_access_key|aws_secret_key|secret_access_key)["']?[ \t]*[:=][ \t]*["']?([A-Za-z0-9/+=]{40})["']?`,
    flags: 'gi',
    valueGroup: 1,
    validate: 'token-random',
  },
  {
    id: 'gcp-api-key',
    label: { zh: 'GCP API 密钥', en: 'GCP API key' },
    pattern: String.raw`(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])`,
    prefixPattern: '^AIza',
    validate: 'token-random',
  },
  {
    id: 'github-token',
    label: { zh: 'GitHub token', en: 'GitHub token' },
    pattern: String.raw`(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{82})(?![A-Za-z0-9_])`,
    prefixPattern: '^(?:gh[pousr]_|github_pat_)',
    validate: 'github-token',
  },
  {
    id: 'gitlab-token',
    label: { zh: 'GitLab token', en: 'GitLab token' },
    pattern: String.raw`(?<![A-Za-z0-9_-])glpat-[A-Za-z0-9_-]{20}(?![A-Za-z0-9_-])`,
    prefixPattern: '^glpat-',
    validate: 'token-random',
  },
  {
    id: 'slack-token',
    label: { zh: 'Slack token', en: 'Slack token' },
    pattern: String.raw`(?<![A-Za-z0-9_-])xox[baprs]-(?:[0-9]{10,13}-){1,2}[A-Za-z0-9]{24,34}(?![A-Za-z0-9])`,
    validate: 'slack-token',
  },
  {
    id: 'slack-webhook',
    label: { zh: 'Slack webhook', en: 'Slack webhook' },
    pattern: String.raw`https:\/\/hooks\.slack\.com\/services\/T[A-Za-z0-9_]{8,12}\/B[A-Za-z0-9_]{8,12}\/[A-Za-z0-9_]{20,32}`,
    validate: 'none',
  },
  {
    id: 'discord-webhook',
    label: { zh: 'Discord webhook', en: 'Discord webhook' },
    pattern: String.raw`https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/[0-9]{17,20}\/[A-Za-z0-9_-]{60,}`,
    validate: 'none',
  },
  {
    id: 'stripe-key',
    label: { zh: 'Stripe 密钥', en: 'Stripe key' },
    pattern: String.raw`(?<![A-Za-z0-9_])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,40}(?![A-Za-z0-9])`,
    prefixPattern: '^(?:sk|rk)_(?:live|test)_',
    validate: 'token-random',
  },
  {
    id: 'anthropic-key',
    label: { zh: 'Anthropic 密钥', en: 'Anthropic key' },
    pattern: String.raw`(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])`,
    prefixPattern: '^sk-ant-',
    validate: 'token-random',
  },
  {
    id: 'openrouter-key',
    label: { zh: 'OpenRouter 密钥', en: 'OpenRouter key' },
    pattern: String.raw`(?<![A-Za-z0-9_-])sk-or-v1-[a-f0-9]{64}(?![A-Za-z0-9])`,
    prefixPattern: '^sk-or-v1-',
    validate: 'token-random',
  },
  {
    id: 'groq-key',
    label: { zh: 'Groq 密钥', en: 'Groq key' },
    pattern: String.raw`(?<![A-Za-z0-9_])gsk_[A-Za-z0-9]{52}(?![A-Za-z0-9])`,
    prefixPattern: '^gsk_',
    validate: 'token-random',
  },
  {
    id: 'openai-project-key',
    label: { zh: 'OpenAI 项目密钥', en: 'OpenAI project key' },
    pattern: String.raw`(?<![A-Za-z0-9_-])sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])`,
    prefixPattern: '^sk-(?:proj|svcacct|admin)-',
    validate: 'token-random',
  },
  {
    id: 'openai-key',
    label: { zh: 'OpenAI 密钥', en: 'OpenAI key' },
    pattern: String.raw`(?<![A-Za-z0-9_-])sk-[A-Za-z0-9]{20,}(?![A-Za-z0-9])`,
    prefixPattern: '^sk-',
    validate: 'token-random',
  },
  {
    id: 'npm-token',
    label: { zh: 'npm token', en: 'npm token' },
    pattern: String.raw`(?<![A-Za-z0-9_])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])`,
    prefixPattern: '^npm_',
    validate: 'npm-token',
  },
  {
    id: 'pypi-token',
    label: { zh: 'PyPI token', en: 'PyPI token' },
    pattern: String.raw`(?<![A-Za-z0-9_])pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}(?![A-Za-z0-9_-])`,
    prefixPattern: '^pypi-AgEIcHlwaS5vcmc',
    validate: 'token-random',
  },
  {
    id: 'huggingface-token',
    label: { zh: 'Hugging Face token', en: 'Hugging Face token' },
    pattern: String.raw`(?<![A-Za-z0-9_])hf_[A-Za-z0-9]{34,64}(?![A-Za-z0-9])`,
    prefixPattern: '^hf_',
    validate: 'token-random',
  },
  {
    id: 'jwt',
    label: { zh: 'JWT', en: 'JWT' },
    pattern: String.raw`(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])`,
    validate: 'jwt',
  },
  {
    id: 'age-secret-key',
    label: { zh: 'age 私钥', en: 'age secret key' },
    pattern: String.raw`(?<![A-Za-z0-9-])AGE-SECRET-KEY-1[0-9A-Z]{58}(?![A-Za-z0-9])`,
    prefixPattern: '^AGE-SECRET-KEY-1',
    validate: 'age-secret-key',
  },
  {
    id: 'google-oauth-secret',
    label: { zh: 'Google OAuth 密钥', en: 'Google OAuth secret' },
    pattern: String.raw`(?<![A-Za-z0-9_-])GOCSPX-[A-Za-z0-9_-]{28}(?![A-Za-z0-9_-])`,
    prefixPattern: '^GOCSPX-',
    validate: 'token-random',
  },
  {
    id: 'digitalocean-token',
    label: { zh: 'DigitalOcean token', en: 'DigitalOcean token' },
    pattern: String.raw`(?<![A-Za-z0-9_])dop_v1_[a-f0-9]{64}(?![a-f0-9])`,
    prefixPattern: '^dop_v1_',
    validate: 'token-random',
  },
  {
    id: 'shopify-token',
    label: { zh: 'Shopify token', en: 'Shopify token' },
    pattern: String.raw`(?<![A-Za-z0-9_])shp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}(?![a-fA-F0-9])`,
    prefixPattern: '^shp(?:at|ss|ca|pa)_',
    validate: 'token-random',
  },
  {
    id: 'sendgrid-key',
    label: { zh: 'SendGrid 密钥', en: 'SendGrid key' },
    pattern: String.raw`(?<![A-Za-z0-9_-])SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])`,
    prefixPattern: '^SG\\.',
    validate: 'token-random',
  },
  {
    id: 'telegram-bot-token',
    label: { zh: 'Telegram bot token', en: 'Telegram bot token' },
    pattern: String.raw`(?<![0-9])[0-9]{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])`,
    validate: 'telegram-bot-token',
  },
  {
    id: 'twilio-key',
    label: { zh: 'Twilio 密钥', en: 'Twilio key' },
    pattern: String.raw`(?<![A-Za-z0-9])SK[0-9a-fA-F]{32}(?![A-Za-z0-9])`,
    contextPattern: String.raw`twilio|account[_-]?sid|auth[_-]?token`,
    prefixPattern: '^SK',
    validate: 'token-random',
  },
  {
    id: 'datadog-api-key',
    label: { zh: 'Datadog API 密钥', en: 'Datadog API key' },
    pattern: String.raw`(?:dd_api_key|datadog_api_key)["']?[ \t]*[:=][ \t]*["']?([a-f0-9]{32})["']?`,
    flags: 'gi',
    valueGroup: 1,
    validate: 'token-random',
  },
  {
    id: 'azure-storage-key',
    label: { zh: 'Azure 存储密钥', en: 'Azure storage key' },
    pattern: String.raw`AccountKey=([A-Za-z0-9+/]{86,88}=)`,
    valueGroup: 1,
    validate: 'token-random',
  },
  {
    id: 'http-authorization',
    label: { zh: 'HTTP Authorization 令牌', en: 'HTTP Authorization token' },
    pattern: String.raw`Authorization["']?[ \t]*:[ \t]*["']?(?:Bearer|token)[ \t]+([A-Za-z0-9._~+/=-]{20,256})(?![A-Za-z0-9._~+/=-])`,
    flags: 'gi',
    valueGroup: 1,
    validate: 'token-random',
  },
  {
    id: 'aliyun-access-key',
    label: { zh: '阿里云 AccessKey ID', en: 'Alibaba Cloud AccessKey ID' },
    pattern: String.raw`(?<![A-Za-z0-9])LTAI[A-Za-z0-9]{20}(?![A-Za-z0-9])`,
    prefixPattern: '^LTAI',
    validate: 'token-random',
  },
  {
    id: 'tencent-secret-id',
    label: { zh: '腾讯云 SecretId', en: 'Tencent Cloud SecretId' },
    pattern: String.raw`(?<![A-Za-z0-9])AKID[A-Za-z0-9]{32}(?![A-Za-z0-9])`,
    prefixPattern: '^AKID',
    validate: 'token-random',
  },
  {
    id: 'feishu-webhook',
    label: { zh: '飞书机器人 Webhook', en: 'Feishu/Lark bot webhook' },
    pattern: String.raw`https:\/\/open\.(?:feishu\.cn|larksuite\.com)\/open-apis\/bot\/v2\/hook\/[0-9a-f-]{36}`,
    validate: 'none',
  },
  {
    id: 'dingtalk-webhook',
    label: { zh: '钉钉机器人 Webhook', en: 'DingTalk bot webhook' },
    pattern: String.raw`https:\/\/oapi\.dingtalk\.com\/robot\/send\?access_token=[a-f0-9]{64}`,
    validate: 'none',
  },
  {
    id: 'wecom-webhook',
    label: { zh: '企业微信机器人 Webhook', en: 'WeCom bot webhook' },
    pattern: String.raw`https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[0-9a-f-]{36}`,
    validate: 'none',
  },
  {
    id: 'vault-token',
    label: { zh: 'HashiCorp Vault 令牌', en: 'HashiCorp Vault token' },
    pattern: String.raw`(?<![A-Za-z0-9._-])hv[sb]\.[A-Za-z0-9_-]{24,}(?![A-Za-z0-9_-])`,
    prefixPattern: '^hv[sb]\\.',
    validate: 'token-random',
  },
  {
    id: 'tailscale-key',
    label: { zh: 'Tailscale 密钥', en: 'Tailscale key' },
    pattern: String.raw`(?<![A-Za-z0-9_-])tskey-(?:auth|api|client)-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])`,
    prefixPattern: '^tskey-(?:auth|api|client)-',
    validate: 'token-random',
  },
  {
    id: 'npmrc-auth-token',
    label: { zh: 'npmrc 认证令牌', en: 'npmrc auth token' },
    pattern: String.raw`:_authToken=([A-Za-z0-9._~+/=-]{20,256})(?![A-Za-z0-9._~+/=-])`,
    valueGroup: 1,
    validate: 'token-random',
  },
  {
    id: 'kubeconfig-client-key',
    label: { zh: 'kubeconfig 客户端私钥数据', en: 'kubeconfig client-key-data' },
    pattern: String.raw`client-key-data["']?[ \t]*:[ \t]*["']?([A-Za-z0-9+/]{120,}={0,2})["']?`,
    flags: 'gi',
    valueGroup: 1,
    validate: 'long-base64-secret',
  },
];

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

  // 0 = 不超时：命中后一直等待人工在弹窗中确认（默认）。
  // >0 = 旧版行为：超时未响应自动拒绝（5000–600000 毫秒，谨慎启用）。
  timeoutMs: 0,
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
  disabledDetectors: [],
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
