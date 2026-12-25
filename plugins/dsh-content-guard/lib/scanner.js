import { createHash } from 'node:crypto';
import {
  ALLOWED_SCAN_ROLES,
  AUXILIARY_PURPOSES,
  BASE64_PEM_MIN_LENGTH,
  BASE64_PEM_PREFIXES,
  BOUNDARY_PLACEHOLDER_HINTS,
  COMMAND_WRAPPER_TOKENS,
  CONFIDENCE_LABELS,
  COPY_COMMAND_TOKENS,
  DEFAULT_ALLOWLIST_PATTERN_SOURCE,
  DEFAULT_SETTINGS,
  ENTROPY_THRESHOLDS,
  EXCERPT_LIMITS,
  FILE_NAME_RULE_ORDER,
  FILE_RULE_ORDER,
  INTERPRETER_READ_COMMANDS,
  JWT_ALLOWED_ALGS,
  KEY_PATH_EXCLUDED_BASENAMES,
  KEY_PATH_EXCLUDED_SUFFIXES,
  KEY_PATH_EXTENSIONS,
  KNOWN_EXAMPLE_TOKENS,
  LIKELY_KEY_FILE_NAME_GLOBS,
  MATCHED_CLOSE,
  MATCHED_OPEN,
  MAX_SECRET_VALUE_LENGTH,
  MIN_SECRET_VALUE_LENGTH,
  MIN_URI_PASSWORD_LENGTH,
  OPENSSL_KEY_SUBCOMMANDS,
  PATTERN_SOURCE,
  PEM_BODY_HINTS,
  PEM_BODY_SCAN_LIMIT,
  PEM_BODY_WINDOW,
  PEM_HEADER_CHAR_LIMIT,
  PEM_HEADER_LINE_LIMIT,
  PEM_MIN_BASE64,
  PLACEHOLDER_HINTS,
  PRIVATE_KEY_BASENAMES,
  PUBLIC_FILE_NAME_EXCLUDES,
  READ_COMMAND_TOKENS,
  REASON_HEADER,
  REFERENCE_VALUE_PATTERN_SOURCE,
  ROLE_LABELS,
  RULE_META,
  SENSITIVE_FILE_NAME_GLOBS,
  SENSITIVITY_LEVELS,
  SENSITIVITY_PRESETS,
  STRONG_PLACEHOLDER_HINTS,
  TEXT_RULE_ORDER,
  TOKEN_DETECTORS,
  TOKEN_PLACEHOLDER_HINTS,
  URI_HOST_ALLOWLIST,
  WRAPPER_FLAGS_WITH_VALUE,
} from './rules.js';

const REGEX = {
  pemHeader: new RegExp(PATTERN_SOURCE.pemPrivateKeyHeader, 'g'),
  secretAssignment: new RegExp(PATTERN_SOURCE.secretAssignment, 'gi'),
  uriEmbeddedCredentials: new RegExp(PATTERN_SOURCE.uriEmbeddedCredentials, 'gi'),
};

export const TEXT_SCAN_LIMIT = 2 * 1024 * 1024;

const MAX_USER_PATTERN_LENGTH = 512;

const MAX_MATCHES_PER_RULE_PER_BLOCK = 32;

const SMALL_EXACT_REPEAT_LIMIT = 16;

const ANSI_AND_ZERO_WIDTH_RE = /\u001b\[[0-?]*[ -/]*[@-~]|[\u200b-\u200d\ufeff]/g;
const ANSI_OR_ZERO_WIDTH_TEST = /\u001b\[|[\u200b-\u200d\ufeff]/;

/**
 * 保守判断一个用户正则是否含“被量词修饰的分组内部还有量词”的嵌套结构。
 * 区分小常数精确重复（如 IPv4 的 {3}、MAC 的 {5}）与无界/可变范围量词，避免误杀合法定长模式。
 */
function hasNestedQuantifier(source) {
  const readQuantifier = (index) => {
    const char = source[index];
    if (char === '*' || char === '+' || char === '?') {
      return { end: index + 1, unbounded: char !== '?', exactSmall: false };
    }
    if (char === '{') {
      const match = /^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(index));
      if (match !== null) {
        const min = Number(match[1]);
        const hasComma = match[0].includes(',');
        const maxStr = match[2];
        if (!hasComma) {
          return {
            end: index + match[0].length,
            unbounded: min > SMALL_EXACT_REPEAT_LIMIT,
            exactSmall: min <= SMALL_EXACT_REPEAT_LIMIT,
          };
        }
        const max = maxStr === '' || maxStr === undefined ? Number.POSITIVE_INFINITY : Number(maxStr);
        return {
          end: index + match[0].length,
          unbounded: max === Number.POSITIVE_INFINITY || max > SMALL_EXACT_REPEAT_LIMIT,
          exactSmall: max <= SMALL_EXACT_REPEAT_LIMIT,
        };
      }
    }
    return null;
  };
  const stack = [{ hasUnbounded: false, hasAnyQuantifier: false }];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === '\\') {
      index += 2;
      continue;
    }
    if (char === '[') {
      index += 1;
      if (source[index] === '^') index += 1;
      if (source[index] === ']') index += 1;
      while (index < source.length) {
        if (source[index] === '\\') {
          index += 2;
          continue;
        }
        if (source[index] === ']') {
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }
    if (char === '(') {
      let next = index + 1;
      if (source[next] === '?') {
        const kind = source[next + 1];
        if (kind === ':' || kind === '=' || kind === '!') next += 2;
        else if (kind === '<') {
          const after = source[next + 2];
          if (after === '=' || after === '!') next += 3;
          else {
            const close = source.indexOf('>', next + 2);
            next = close === -1 ? source.length : close + 1;
          }
        } else next += 1;
      }
      stack.push({ hasUnbounded: false, hasAnyQuantifier: false });
      index = next;
      continue;
    }
    if (char === ')') {
      const frame = stack.pop() ?? { hasUnbounded: false, hasAnyQuantifier: false };
      index += 1;
      const q = readQuantifier(index);
      if (q !== null) {
        if (q.unbounded && frame.hasAnyQuantifier) return true;
        if (frame.hasUnbounded) return true;
        index = q.end;
        if (source[index] === '?') index += 1;
        if (stack.length > 0) {
          const parent = stack[stack.length - 1];
          parent.hasAnyQuantifier = true;
          if (q.unbounded || frame.hasUnbounded) parent.hasUnbounded = true;
        }
      } else if (stack.length > 0) {
        const parent = stack[stack.length - 1];
        if (frame.hasAnyQuantifier) parent.hasAnyQuantifier = true;
        if (frame.hasUnbounded) parent.hasUnbounded = true;
      }
      continue;
    }
    const q = readQuantifier(index);
    if (q !== null) {
      if (stack.length > 0) {
        const top = stack[stack.length - 1];
        top.hasAnyQuantifier = true;
        if (q.unbounded) top.hasUnbounded = true;
      }
      index = q.end;
      if (source[index] === '?') index += 1;
      continue;
    }
    index += 1;
  }
  return false;
}

const REFERENCE_VALUE_REGEXPS = REFERENCE_VALUE_PATTERN_SOURCE.map((source) => new RegExp(source));

const DEFAULT_ALLOWLIST_REGEXPS = DEFAULT_ALLOWLIST_PATTERN_SOURCE.map((source) => new RegExp(source, 'i'));

const URI_HOST_REGEXPS = URI_HOST_ALLOWLIST.map((source) => new RegExp(source, 'i'));

const KNOWN_EXAMPLE_SET = new Set(KNOWN_EXAMPLE_TOKENS);

const JWT_ALLOWED_ALG_SET = new Set(JWT_ALLOWED_ALGS);

const DETECTOR_ANCHORS = {
  'aws-access-key': ['AKIA', 'ASIA', 'ABIA', 'ACCA', 'AGPA', 'AIDA', 'AIPA', 'ANPA', 'ANVA', 'AROA', 'ASCA'],
  'aws-secret-key': ['secret_access_key', 'aws_secret_key'],
  'gcp-api-key': ['AIza'],
  'github-token': ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'github_pat_'],
  'gitlab-token': ['glpat-'],
  'slack-token': ['xoxb-', 'xoxa-', 'xoxp-', 'xoxr-', 'xoxs-'],
  'slack-webhook': ['hooks.slack.com/services/'],
  'discord-webhook': ['/api/webhooks/'],
  'stripe-key': ['sk_live_', 'sk_test_', 'rk_live_', 'rk_test_'],
  'anthropic-key': ['sk-ant-'],
  'openrouter-key': ['sk-or-v1-'],
  'groq-key': ['gsk_'],
  'openai-project-key': ['sk-proj-', 'sk-svcacct-', 'sk-admin-'],
  'openai-key': ['sk-'],
  'npm-token': ['npm_'],
  'pypi-token': ['pypi-AgEIcHlwaS5vcmc'],
  'huggingface-token': ['hf_'],
  jwt: ['eyJ'],
  'age-secret-key': ['AGE-SECRET-KEY-1'],
  'google-oauth-secret': ['GOCSPX-'],
  'digitalocean-token': ['dop_v1_'],
  'shopify-token': ['shpat_', 'shpss_', 'shpca_', 'shppa_'],
  'sendgrid-key': ['SG.'],
  'telegram-bot-token': [':AA'],
  'twilio-key': ['SK'],
  'datadog-api-key': ['dd_api_key', 'datadog_api_key'],
  'azure-storage-key': ['AccountKey='],
  'http-authorization': ['authorization'],
  'aliyun-access-key': ['LTAI'],
  'tencent-secret-id': ['AKID'],
  'feishu-webhook': ['open-apis/bot/v2/hook/'],
  'dingtalk-webhook': ['oapi.dingtalk.com/robot/send'],
  'wecom-webhook': ['qyapi.weixin.qq.com/cgi-bin/webhook/send'],
  'vault-token': ['hvs.', 'hvb.'],
  'tailscale-key': ['tskey-'],
  'npmrc-auth-token': [':_authToken='],
  'kubeconfig-client-key': ['client-key-data'],
};

const TOKEN_DETECTOR_PLANS = TOKEN_DETECTORS.map((detector) => {
  const flags = detector.flags ?? 'g';
  const caseInsensitive = flags.includes('i');
  const rawAnchors = DETECTOR_ANCHORS[detector.id] ?? null;
  return {
    detector,
    regexp: new RegExp(detector.pattern, flags),
    contextRegexp:
      typeof detector.contextPattern === 'string' ? new RegExp(detector.contextPattern, 'i') : null,
    prefixRegexp:
      typeof detector.prefixPattern === 'string' ? new RegExp(detector.prefixPattern) : null,
    valueGroup: Number.isInteger(detector.valueGroup) ? detector.valueGroup : 0,
    caseInsensitive,
    anchors: rawAnchors ? (caseInsensitive ? rawAnchors.map((a) => a.toLowerCase()) : rawAnchors) : null,
  };
});

const SETS = {
  readCommands: new Set(READ_COMMAND_TOKENS),
  interpreterCommands: new Set(INTERPRETER_READ_COMMANDS),
  copyCommands: new Set(COPY_COMMAND_TOKENS),
  opensslKeySubcommands: new Set(OPENSSL_KEY_SUBCOMMANDS),
  wrappers: new Set(COMMAND_WRAPPER_TOKENS),
  wrapperFlagsWithValue: new Set(WRAPPER_FLAGS_WITH_VALUE),
  privateKeyBasenames: new Set(PRIVATE_KEY_BASENAMES),
  keyPathExtensions: new Set(KEY_PATH_EXTENSIONS),
  excludedBasenames: new Set(KEY_PATH_EXCLUDED_BASENAMES),
  excludedSuffixes: new Set(KEY_PATH_EXCLUDED_SUFFIXES),
};

const COMMAND_SEPARATOR = /\r?\n|;|&&|\|\||\|/g;

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

const BINARY_SAMPLE_BYTES = 8192;

const BINARY_CONTROL_RATIO = 0.1;

const NUMBER_MARKERS = [
  '①',
  '②',
  '③',
  '④',
  '⑤',
  '⑥',
  '⑦',
  '⑧',
  '⑨',
  '⑩',
  '⑪',
  '⑫',
  '⑬',
  '⑭',
  '⑮',
  '⑯',
  '⑰',
  '⑱',
  '⑲',
  '⑳',
];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stringArray(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === 'string' && item.length > 0);
}

function boolSetting(config, key) {
  return typeof config[key] === 'boolean' ? config[key] : DEFAULT_SETTINGS[key];
}

function clampInt(value, min, max, fallback) {
  if (!Number.isFinite(value)) return fallback;
  const int = Math.floor(value);
  if (int < min) return min;
  if (int > max) return max;
  return int;
}

/** timeoutMs 归一化：0 = 不超时（一直等待人工确认）；正数限定在 5000–600000。 */
function normalizeTimeout(value, fallback) {
  if (!Number.isFinite(value)) return fallback;
  const int = Math.floor(value);
  if (int <= 0) return 0;
  return Math.min(600000, Math.max(5000, int));
}

function execAll(regex, text) {
  const results = [];
  regex.lastIndex = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    results.push({
      index: match.index,
      matchText: match[0],
      groups: match.slice(1),
    });
  }
  regex.lastIndex = 0;
  return results;
}

function shannonEntropy(value) {
  if (typeof value !== 'string' || value.length === 0) return 0;
  const chars = Array.from(value);
  const counts = new Map();
  for (const char of chars) counts.set(char, (counts.get(char) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const probability = count / chars.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}

function isPlaceholderValue(value, minLength) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length < minLength) return true;
  if (trimmed.length > MAX_SECRET_VALUE_LENGTH) return true;
  const first = trimmed[0];
  let allSame = true;
  for (let i = 1; i < trimmed.length; i += 1) {
    if (trimmed[i] !== first) {
      allSame = false;
      break;
    }
  }
  if (allSame) return true;
  if (trimmed.includes('<') || trimmed.includes('>')) return true;
  const lower = trimmed.toLowerCase();
  for (const hint of STRONG_PLACEHOLDER_HINTS) {
    if (lower.includes(hint)) return true;
  }
  const entropy = shannonEntropy(trimmed);
  for (const hint of BOUNDARY_PLACEHOLDER_HINTS) {
    if (!lower.includes(hint)) continue;
    if (lower === hint || entropy < 3.4) return true;
    const escaped = hint.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(lower)) return true;
  }
  return false;
}

function isReferenceValue(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  for (const regexp of REFERENCE_VALUE_REGEXPS) {
    if (regexp.test(value)) return true;
  }
  return false;
}

function isDefaultAllowlisted(value) {
  for (const regexp of DEFAULT_ALLOWLIST_REGEXPS) {
    if (regexp.test(value)) return true;
  }
  return false;
}

function charClassCount(value) {
  let lower = false;
  let upper = false;
  let digit = false;
  let symbol = false;
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code >= 97 && code <= 122) lower = true;
    else if (code >= 65 && code <= 90) upper = true;
    else if (code >= 48 && code <= 57) digit = true;
    else symbol = true;
  }
  return (lower ? 1 : 0) + (upper ? 1 : 0) + (digit ? 1 : 0) + (symbol ? 1 : 0);
}

function containsSequentialRun(value, minRun) {
  if (typeof value !== 'string' || value.length < minRun) return false;
  const lower = value.toLowerCase();
  let run = 1;
  for (let index = 1; index < lower.length; index += 1) {
    const delta = lower.charCodeAt(index) - lower.charCodeAt(index - 1);
    run = delta === 1 || delta === -1 ? run + 1 : 1;
    if (run >= minRun) return true;
  }
  return false;
}

function isRepeatedPattern(value) {
  if (typeof value !== 'string' || value.length < 4) return false;
  if (/^(.)\1+$/.test(value)) return true;
  const maxUnit = Math.floor(value.length / 2);
  for (let unit = 1; unit <= maxUnit; unit += 1) {
    if (value.length % unit !== 0) continue;
    let repeated = true;
    for (let index = unit; index < value.length; index += 1) {
      if (value[index] !== value[index % unit]) {
        repeated = false;
        break;
      }
    }
    if (repeated) return true;
  }
  return false;
}

function isCamelCaseIdentifier(value) {
  return /^[a-z][a-z]*(?:[A-Z][a-z]+){2,}$/.test(value) || /^[A-Z][a-z]+(?:[A-Z][a-z]+)+$/.test(value);
}

function isWordSlug(value) {
  return /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+$/.test(value);
}

function isWordPhrase(value) {
  return /^[A-Za-z]+(?:[ _-][A-Za-z]+)+$/.test(value) || /^[a-z]+$/.test(value);
}

function isPathLike(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (/^(?:\.{0,2}[\\/]|~[\\/]?|[A-Za-z]:[\\/])/.test(value)) return true;
  return /^(?:file|https?):\/\//i.test(value);
}

function isBareExpressionLike(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (/[(){}[\]<>"'`]/.test(value)) return true;
  if (value.includes('.')) return true;
  return /=>|\?\?|\?\.|\|\||&&|::|->|\$\{|\{\{/.test(value);
}

function isQuotedExpressionLike(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (/\$\{|\{\{|`/.test(value)) return true;
  return /^[\w$.]+\s*\(/.test(value);
}

const BASE62_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(input) {
  let crc = 0xffffffff;
  for (let i = 0; i < input.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ input.charCodeAt(i)) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeBase62Padded(value, length) {
  let num = value >>> 0;
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out = BASE62_ALPHABET[num % 62] + out;
    num = Math.floor(num / 62);
  }
  return num === 0 ? out : null;
}

function hasValidBase62Crc32Suffix(value, prefixLength) {
  if (typeof value !== 'string' || value.length !== prefixLength + 36) return false;
  const payload = value.slice(prefixLength, prefixLength + 30);
  const checksum = value.slice(prefixLength + 30);
  return encodeBase62Padded(crc32(payload), 6) === checksum;
}

function bech32Polymod(values) {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i += 1) {
      if (((top >>> i) & 1) !== 0) chk ^= BECH32_GENERATOR[i];
    }
  }
  return chk >>> 0;
}

function hasValidBech32Checksum(value) {
  if (typeof value !== 'string') return false;
  const lower = value.toLowerCase();
  if (value !== lower && value !== value.toUpperCase()) return false;
  const pos = lower.lastIndexOf('1');
  if (pos < 1 || pos + 7 > lower.length) return false;
  const hrp = lower.slice(0, pos);
  const dataPart = lower.slice(pos + 1);
  const data = [];
  for (let i = 0; i < dataPart.length; i += 1) {
    const idx = BECH32_CHARSET.indexOf(dataPart[i]);
    if (idx === -1) return false;
    data.push(idx);
  }
  const expanded = [];
  for (let i = 0; i < hrp.length; i += 1) expanded.push(hrp.charCodeAt(i) >>> 5);
  expanded.push(0);
  for (let i = 0; i < hrp.length; i += 1) expanded.push(hrp.charCodeAt(i) & 31);
  for (const d of data) expanded.push(d);
  return bech32Polymod(expanded) === 1;
}

function isTokenPlaceholderBody(body, minLength = 8) {
  if (typeof body !== 'string') return true;
  const trimmed = body.trim();
  if (trimmed.length === 0 || trimmed.length < minLength) return true;
  if (trimmed.length > MAX_SECRET_VALUE_LENGTH) return true;
  const first = trimmed[0];
  let allSame = true;
  for (let i = 1; i < trimmed.length; i += 1) {
    if (trimmed[i] !== first) {
      allSame = false;
      break;
    }
  }
  if (allSame) return true;
  if (trimmed.includes('<') || trimmed.includes('>')) return true;
  const lower = trimmed.toLowerCase();
  for (const hint of TOKEN_PLACEHOLDER_HINTS) {
    if (lower.includes(hint)) return true;
  }
  return false;
}

function stripDetectorPrefix(value, prefixRegexp) {
  if (prefixRegexp instanceof RegExp) return value.replace(prefixRegexp, '');
  return value;
}

function isLikelyRandomToken(value, options = {}) {
  if (typeof value !== 'string' || value.length < 16) return false;
  if (KNOWN_EXAMPLE_SET.has(value)) return false;
  if (options.tokenBody === true) {
    if (isTokenPlaceholderBody(value, options.minLength ?? 8)) return false;
  } else {
    if (isPlaceholderValue(value, options.minLength ?? 8)) return false;
    if (containsSequentialRun(value, 5)) return false;
  }
  if (isRepeatedPattern(value)) return false;
  if (options.requireMixedClasses !== false && charClassCount(value) < 2) return false;
  if (options.requireDigit !== false && !/[0-9]/.test(value)) return false;
  const minEntropy = Number.isFinite(options.minEntropy) ? options.minEntropy : ENTROPY_THRESHOLDS.token;
  return shannonEntropy(value) >= minEntropy;
}

function decodeBase64UrlJson(segment) {
  try {
    const text = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isLikelyJwt(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split('.');
  if (parts.length !== 3) return false;
  if (parts.some((part) => part.length < 8)) return false;
  if (!/^[A-Za-z0-9_-]+$/.test(parts[2])) return false;
  if (isDefaultAllowlisted(value)) return false;
  const header = decodeBase64UrlJson(parts[0]);
  if (header === null || typeof header.alg !== 'string' || !JWT_ALLOWED_ALG_SET.has(header.alg)) return false;
  return decodeBase64UrlJson(parts[1]) !== null;
}

function hasPemBodyHint(body) {
  const lower = body.toLowerCase();
  for (const hint of PEM_BODY_HINTS) {
    if (lower.includes(hint)) return true;
  }
  return false;
}

const TOKEN_VALIDATORS = {
  'aws-access-key': (value) => {
    if (!/^(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AIPA|ANPA|ANVA|AROA|ASCA)[A-Z0-9]{16}$/.test(value)) return false;
    if (KNOWN_EXAMPLE_SET.has(value)) return false;
    const body = value.slice(4);
    if (isTokenPlaceholderBody(body, 8) || isRepeatedPattern(body) || containsSequentialRun(body, 5)) return false;
    // RFC 4648 Base32 suffix ([A-Z2-7]{16}) is strong structural signal; fallback keeps synthetic fixtures working.
    return shannonEntropy(value) >= 3.0;
  },
  'github-token': (value, detector) => {
    if (/^gh[pousr]_[A-Za-z0-9]{36}$/.test(value) && hasValidBase62Crc32Suffix(value, 4)) return true;
    const body = stripDetectorPrefix(value, detector?.prefixRegexp);
    return isLikelyRandomToken(body, { tokenBody: true });
  },
  'npm-token': (value, detector) => {
    if (/^npm_[A-Za-z0-9]{36}$/.test(value) && hasValidBase62Crc32Suffix(value, 4)) return true;
    const body = stripDetectorPrefix(value, detector?.prefixRegexp);
    return isLikelyRandomToken(body, { tokenBody: true });
  },
  'age-secret-key': (value, detector) => {
    if (hasValidBech32Checksum(value)) return true;
    const body = stripDetectorPrefix(value, detector?.prefixRegexp);
    return isLikelyRandomToken(body, { tokenBody: true, requireDigit: true });
  },
  'token-random': (value, detector) => {
    const body = stripDetectorPrefix(value, detector?.prefixRegexp);
    return isLikelyRandomToken(body, { tokenBody: true });
  },
  'long-base64-secret': (value) => {
    if (typeof value !== 'string' || value.length < 120) return false;
    if (isRepeatedPattern(value)) return false;
    const lower = value.toLowerCase();
    for (const hint of TOKEN_PLACEHOLDER_HINTS) {
      if (lower.includes(hint)) return false;
    }
    return charClassCount(value) >= 2 && /[0-9]/.test(value) && shannonEntropy(value) >= 3.8;
  },
  random: (value) => isLikelyRandomToken(value),
  'slack-token': (value) => {
    const suffix = value.slice(value.lastIndexOf('-') + 1);
    return /^[A-Za-z0-9]{24,34}$/.test(suffix) && isLikelyRandomToken(suffix, { tokenBody: true });
  },
  'telegram-bot-token': (value) => {
    const separator = value.indexOf(':');
    return separator > 0 && isLikelyRandomToken(value.slice(separator + 1), { tokenBody: true });
  },
  jwt: (value) => isLikelyJwt(value),
  none: () => true,
};

function validateTokenValue(detector, value, plan) {
  const validator = TOKEN_VALIDATORS[detector.validate] ?? TOKEN_VALIDATORS.random;
  return validator(value, plan ?? detector) === true;
}

function validateAssignmentValue(value, quoted, settings) {
  if (typeof value !== 'string') return false;
  const minLength = MIN_SECRET_VALUE_LENGTH;
  if (value.length < minLength) return false;
  if (value.length > MAX_SECRET_VALUE_LENGTH) return false;
  if (isPlaceholderValue(value, minLength)) return false;
  if (isReferenceValue(value)) return false;
  if (isDefaultAllowlisted(value)) return false;
  if (isRepeatedPattern(value)) return false;
  if (containsSequentialRun(value, quoted ? 6 : 4)) return false;

  if (quoted) {
    if (isCamelCaseIdentifier(value)) return false;
    if (isWordSlug(value)) return false;
    if (isWordPhrase(value)) return false;
    if (isPathLike(value)) return false;
    if (isQuotedExpressionLike(value)) return false;
    if (charClassCount(value) < 2) return false;
    const threshold =
      value.length < ENTROPY_THRESHOLDS.assignmentShortLength
        ? ENTROPY_THRESHOLDS.assignmentShort
        : ENTROPY_THRESHOLDS.assignment;
    return shannonEntropy(value) >= threshold;
  }

  if (isBareExpressionLike(value)) return false;
  if (isPathLike(value)) return false;
  if (isCamelCaseIdentifier(value)) return false;
  if (isWordSlug(value)) return false;
  if (isWordPhrase(value)) return false;
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return false;
  return shannonEntropy(value) >= ENTROPY_THRESHOLDS.assignmentUnquoted;
}

function validateUriPassword(value, settings) {
  if (typeof value !== 'string') return false;
  if (value.length < MIN_URI_PASSWORD_LENGTH) return false;
  if (value.length > MAX_SECRET_VALUE_LENGTH) return false;
  if (isPlaceholderValue(value, MIN_URI_PASSWORD_LENGTH)) return false;
  if (isReferenceValue(value)) return false;
  if (isDefaultAllowlisted(value)) return false;
  if (isRepeatedPattern(value)) return false;
  if (containsSequentialRun(value, 4)) return false;
  if (isCamelCaseIdentifier(value) || isWordSlug(value) || isWordPhrase(value)) return false;
  if (isBareExpressionLike(value)) return false;
  if (charClassCount(value) < 2) return false;
  return shannonEntropy(value) >= ENTROPY_THRESHOLDS.uriPassword;
}

function isAllowlistedUriHost(host) {
  const hostname = String(host).replace(/^[^@]*@/, '').split(/[:/?#]/)[0];
  if (hostname.length === 0) return false;
  for (const regexp of URI_HOST_REGEXPS) {
    if (regexp.test(hostname)) return true;
  }
  return false;
}

function isBase64Char(char) {
  if (char === undefined) return false;
  const code = char.charCodeAt(0);
  if (code >= 65 && code <= 90) return true;
  if (code >= 97 && code <= 122) return true;
  if (code >= 48 && code <= 57) return true;
  return char === '+' || char === '/' || char === '=';
}


function skipLiteralNewline(text, cursor, limit) {
  if (cursor + 1 < limit && text[cursor] === '\\' && text[cursor + 1] === 'n') return cursor + 2;
  if (
    cursor + 3 < limit &&
    text[cursor] === '\\' &&
    text[cursor + 1] === 'r' &&
    text[cursor + 2] === '\\' &&
    text[cursor + 3] === 'n'
  ) {
    return cursor + 4;
  }
  return -1;
}

function skipPemHeaders(text, bodyStart, limit) {
  let cursor = bodyStart;
  let skippedLines = 0;
  let skippedChars = 0;
  while (cursor < limit && skippedLines < PEM_HEADER_LINE_LIMIT && skippedChars < PEM_HEADER_CHAR_LIMIT) {
    const lit = skipLiteralNewline(text, cursor, limit);
    if (lit !== -1) {
      skippedChars += lit - cursor;
      cursor = lit;
      skippedLines += 1;
      continue;
    }
    if (text[cursor] === '\r' || text[cursor] === '\n' || text[cursor] === ' ' || text[cursor] === '\t') {
      cursor += 1;
      skippedChars += 1;
      continue;
    }
    // Check for RFC 1421 / OpenPGP header line (literal or JSON-escaped newline terminated).
    const nextRealNl = text.indexOf('\n', cursor);
    const nextLitNl = text.indexOf('\\n', cursor);
    const nextLitCrNl = text.indexOf('\\r\\n', cursor);
    let end = limit;
    if (nextRealNl !== -1 && nextRealNl < end) end = nextRealNl + 1;
    if (nextLitCrNl !== -1 && nextLitCrNl + 4 < end) end = nextLitCrNl + 4;
    if (nextLitNl !== -1 && nextLitNl + 2 < end && (nextLitCrNl === -1 || nextLitNl < nextLitCrNl)) {
      end = nextLitNl + 2;
    }
    const candidate = text.slice(cursor, end).replace(/\\r\\n$|\\n$|\r?\n$/, '');
    if (candidate === '' || /^[ \t]*[A-Za-z0-9][A-Za-z0-9-]*:[ \t]*/.test(candidate)) {
      // Only skip if it truly looks like a header (contains ':' followed by value, or blank).
      if (candidate === '' || !candidate.includes('-----END ')) {
        skippedChars += end - cursor;
        cursor = end;
        skippedLines += 1;
        continue;
      }
    }
    break;
  }
  return cursor;
}

function matchBase64EncodedPrivateKey(text) {
  const byStart = new Map();
  const prefixOffsets = BASE64_PEM_PREFIXES.map((prefix, idx) => ({
    prefix,
    offset: idx === 0 ? 0 : idx === 1 ? 2 : 3,
  }));
  for (const { prefix, offset } of prefixOffsets) {
    let from = 0;
    while (from < text.length) {
      const index = text.indexOf(prefix, from);
      if (index === -1) break;
      from = index + prefix.length;
      const start = index - offset;
      if (start < 0) continue;
      if (offset === 0) {
        if (start > 0 && isBase64Char(text[start - 1])) continue;
      } else {
        let validLead = true;
        for (let k = start; k < index; k += 1) {
          if (!isBase64Char(text[k])) {
            validLead = false;
            break;
          }
        }
        if (!validLead) continue;
      }
      if (byStart.has(start)) continue;
      let cursor = start;
      const limit = Math.min(text.length, start + PEM_BODY_SCAN_LIMIT);
      while (cursor < limit && (isBase64Char(text[cursor]) || text[cursor] === '\n' || text[cursor] === '\r')) {
        cursor += 1;
      }
      const rawRun = text.slice(start, cursor);
      const compact = rawRun.replace(/\s+/g, '');
      if (compact.length < BASE64_PEM_MIN_LENGTH) continue;
      const decodeLen = Math.min(compact.length, 128) & ~3;
      if (decodeLen < 40) continue;
      let head;
      try {
        head = Buffer.from(compact.slice(0, decodeLen), 'base64').toString('utf8');
      } catch {
        continue;
      }
      if (!/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/.test(head)) continue;
      const bodySampleLen = Math.min(compact.length, 1024) & ~3;
      if (bodySampleLen > decodeLen) {
        try {
          const sample = Buffer.from(compact.slice(0, bodySampleLen), 'base64').toString('utf8');
          if (hasPemBodyHint(sample)) continue;
        } catch {
          // ignore partial decode errors
        }
      }
      if (hasPemBodyHint(head)) continue;
      if (shannonEntropy(compact) < ENTROPY_THRESHOLDS.pemBody) continue;
      byStart.set(start, {
        index: start,
        matchText: rawRun,
        highlightStart: 0,
        highlightEnd: Math.min(rawRun.length, 64),
        previewText: 'base64(PRIVATE KEY)',
        secretText: compact,
      });
      from = cursor;
    }
  }
  const matches = [...byStart.values()].sort((a, b) => a.index - b.index);
  const deduped = [];
  let lastEnd = -1;
  for (const match of matches) {
    if (match.index < lastEnd) continue;
    deduped.push(match);
    lastEnd = match.index + match.matchText.length;
  }
  return deduped;
}

function matchPrivateKeyPem(text) {
  if (
    !text.includes('PRIVATE KEY') &&
    !text.includes('LS0tLS1') &&
    !text.includes('0tLS0t') &&
    !text.includes('tLS0tL')
  ) {
    return [];
  }
  const matches = [];
  for (const header of execAll(REGEX.pemHeader, text)) {
    const headerText = header.matchText;
    const type = headerText.slice('-----BEGIN '.length, headerText.length - '-----'.length);
    const endMarker = `-----END ${type}-----`;
    const bodyStart = header.index + headerText.length;

    const runLimit = Math.min(text.length, bodyStart + PEM_BODY_SCAN_LIMIT);
    const contentStart = skipPemHeaders(text, bodyStart, runLimit);
    let cursor = contentStart;
    let runEnd = contentStart;
    let bodyCompact = '';
    while (cursor < runLimit) {
      const lit = skipLiteralNewline(text, cursor, runLimit);
      if (lit !== -1) {
        cursor = lit;
        runEnd = cursor;
        continue;
      }
      const char = text[cursor];
      if (char === '\n' || char === '\r' || char === ' ' || char === '\t') {
        cursor += 1;
        runEnd = cursor;
        continue;
      }
      if (isBase64Char(char)) {
        bodyCompact += char;
        cursor += 1;
        runEnd = cursor;
        continue;
      }
      break;
    }

    const windowEnd = Math.min(runEnd, contentStart + PEM_BODY_WINDOW);
    let base64Count = 0;
    for (let i = contentStart; i < windowEnd; i += 1) {
      const lit = skipLiteralNewline(text, i, windowEnd);
      if (lit !== -1) {
        i = lit - 1;
        continue;
      }
      if (isBase64Char(text[i])) base64Count += 1;
    }
    if (base64Count < PEM_MIN_BASE64) continue;

    const endIndex = text.indexOf(endMarker, runEnd);
    if (endIndex < 0) continue;

    const bodyText = text.slice(contentStart, runEnd);
    if (hasPemBodyHint(bodyText)) continue;
    if (shannonEntropy(bodyCompact) < ENTROPY_THRESHOLDS.pemBody) continue;

    const matchText = text.slice(header.index, endIndex + endMarker.length);
    matches.push({
      index: header.index,

      matchText,
      highlightStart: 0,
      highlightEnd: matchText.length,
      previewText: headerText,
      secretText: matchText,
    });
  }
  const encoded = matchBase64EncodedPrivateKey(text);
  if (encoded.length > 0) matches.push(...encoded);
  matches.sort((a, b) => a.index - b.index);
  return matches;
}

function splitCommandSegments(text) {
  const segments = [];
  COMMAND_SEPARATOR.lastIndex = 0;
  let last = 0;
  let match;
  while ((match = COMMAND_SEPARATOR.exec(text)) !== null) {
    segments.push({ start: last, text: text.slice(last, match.index) });
    last = COMMAND_SEPARATOR.lastIndex;
  }
  segments.push({ start: last, text: text.slice(last) });
  return segments;
}

function stripQuotes(raw) {
  if (typeof raw !== 'string' || raw.length < 2) return raw;
  const first = raw[0];
  const last = raw[raw.length - 1];
  if ((first === '"' && last === '"') || (first === "'" && last === "'")) return raw.slice(1, -1);
  return raw;
}

function tokenizeSegment(segmentText) {
  const tokens = [];
  const regexp = /\S+/g;
  let match;
  while ((match = regexp.exec(segmentText)) !== null) {
    tokens.push({
      raw: match[0],
      start: match.index,
      end: match.index + match[0].length,
      value: stripQuotes(match[0]),
    });
  }
  return tokens;
}

function trimSegment(segmentText) {
  const leadingMatch = /^\s*/.exec(segmentText);
  const leading = leadingMatch ? leadingMatch[0].length : 0;
  const trailingMatch = /\s*$/.exec(segmentText);
  const trailing = trailingMatch ? trailingMatch[0].length : 0;
  const end = Math.max(leading, segmentText.length - trailing);
  return { text: segmentText.slice(leading, end), offset: leading };
}

function findCommandIndex(tokens) {
  let index = 0;
  while (index < tokens.length) {
    const value = tokens[index].value;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(value)) {
      index += 1;
      continue;
    }
    if (SETS.wrappers.has(value.toLowerCase())) {
      index += 1;
      while (index < tokens.length && tokens[index].value.startsWith('-')) {
        const flag = tokens[index].value.toLowerCase();
        index += 1;
        if (SETS.wrapperFlagsWithValue.has(flag) && index < tokens.length) index += 1;
      }
      continue;
    }
    break;
  }
  return index;
}

function isExcludedKeyPathToken(value) {
  const lower = String(value).toLowerCase();
  for (const suffix of SETS.excludedSuffixes) {
    if (lower.endsWith(suffix)) return true;
  }
  const base = lower.split(/[\\/]/).pop() ?? '';
  if (SETS.excludedBasenames.has(base)) return true;
  if (/(^|[\\/])\.ssh[\\/]config$/.test(lower)) return true;
  return false;
}

function isPrivateKeyPathToken(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (isExcludedKeyPathToken(value)) return false;
  const lower = value.toLowerCase();
  const base = lower.split(/[\\/]/).pop() ?? '';
  if (base.length === 0) return false;
  if (SETS.privateKeyBasenames.has(base)) return true;
  const dot = base.lastIndexOf('.');
  if (dot > 0 && SETS.keyPathExtensions.has(base.slice(dot + 1))) return true;
  return /\.ssh[\\/]\*$/.test(lower);
}

function stripShellComment(segmentText) {
  let quote = null;
  for (let i = 0; i < segmentText.length; i += 1) {
    const char = segmentText[i];
    if (quote !== null) {
      if (char === '\\' && quote === '"' && i + 1 < segmentText.length) {
        i += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '#' && (i === 0 || /\s/.test(segmentText[i - 1]))) {
      return segmentText.slice(0, i);
    }
  }
  return segmentText;
}

function commandBasename(raw) {
  const lower = String(raw).toLowerCase();
  const parts = lower.split(/[\\/]/);
  return parts[parts.length - 1] ?? lower;
}

function findKeyPathToken(tokens, from) {
  let previous = '';
  for (let index = from; index < tokens.length; index += 1) {
    const token = tokens[index];
    const value = token.value;
    if (value.length === 0) continue;
    if (/^[0-9]?>>?$/.test(value)) {
      previous = value;
      continue;
    }
    if (value.startsWith('<') && value.length > 1) {
      const redirected = stripQuotes(value.slice(1));
      if (isPrivateKeyPathToken(redirected)) return token;
      previous = value;
      continue;
    }
    if (value === '<') {
      previous = value;
      continue;
    }
    if (value.startsWith('-')) {
      previous = value;
      continue;
    }
    if (/^[0-9]?>>?$/.test(previous)) {
      previous = value;
      continue;
    }
    if (isPrivateKeyPathToken(value)) return token;
    previous = value;
  }
  return null;
}

function findRedirectedKeyPath(tokens, from) {
  let expectInputPath = false;
  for (let index = from; index < tokens.length; index += 1) {
    const token = tokens[index];
    const value = token.value;
    if (value.length === 0) continue;
    if (value.startsWith('<') && value.length > 1) {
      const redirected = stripQuotes(value.slice(1));
      if (isPrivateKeyPathToken(redirected)) return token;
      expectInputPath = false;
      continue;
    }
    if (value === '<') {
      expectInputPath = true;
      continue;
    }
    if (expectInputPath) {
      if (isPrivateKeyPathToken(value)) return token;
      expectInputPath = false;
    }
  }
  return null;
}

const INTERPRETER_KEY_PATH_RE = /(?<![A-Za-z0-9._-])(?:~?[\\/][^\s'"`()\[\],;]*[\\/])?(?:id_(?:rsa|dsa|ecdsa|ed25519)|[A-Za-z0-9._-]+\.(?:pem|key|ppk|p12|pfx|kdbx))(?![A-Za-z0-9._-])/gi;

function findInterpreterKeyPath(segmentText, afterIndex) {
  const slice = segmentText.slice(afterIndex);
  INTERPRETER_KEY_PATH_RE.lastIndex = 0;
  let match;
  while ((match = INTERPRETER_KEY_PATH_RE.exec(slice)) !== null) {
    const candidate = match[0];
    if (isExcludedKeyPathToken(candidate)) continue;
    if (!isPrivateKeyPathToken(candidate)) continue;
    return {
      raw: candidate,
      value: candidate,
      start: afterIndex + match.index,
      end: afterIndex + match.index + candidate.length,
    };
  }
  return null;
}

function scanCommandSegments(text, commandSet, options = {}) {
  const matches = [];
  for (const segment of splitCommandSegments(text)) {
    const uncommented = stripShellComment(segment.text);
    const trimmed = trimSegment(uncommented);
    if (trimmed.text.length === 0) continue;

    const tokens = tokenizeSegment(uncommented);
    if (tokens.length === 0) continue;
    const commandIndex = findCommandIndex(tokens);
    if (commandIndex >= tokens.length) continue;

    const command = commandBasename(tokens[commandIndex].value);
    const isInterpreter = options.includeInterpreters === true && SETS.interpreterCommands.has(command);
    let keyToken = null;
    if (!commandSet.has(command) && !isInterpreter) {
      if (options.includeInterpreters === true) {
        keyToken = findRedirectedKeyPath(tokens, commandIndex + 1);
      }
      if (!keyToken) continue;
    } else if (command === 'openssl') {
      const subcommand = tokens[commandIndex + 1];
      if (!subcommand || !SETS.opensslKeySubcommands.has(subcommand.value.toLowerCase())) continue;
      const hasPublicOutputFlag = tokens
        .slice(commandIndex + 2)
        .some((token) => {
          const lower = token.value.toLowerCase();
          return lower === '-pubout' || lower === '-pubkey';
        });
      if (hasPublicOutputFlag) continue;
      keyToken = findKeyPathToken(tokens, commandIndex + 1);
    } else {
      keyToken = isInterpreter
        ? findInterpreterKeyPath(uncommented, tokens[commandIndex].end)
        : findKeyPathToken(tokens, commandIndex + 1);
    }
    if (!keyToken) continue;

    const highlightStart = keyToken.start - trimmed.offset;
    matches.push({
      index: segment.start + trimmed.offset,
      matchText: trimmed.text,
      highlightStart: Math.max(0, highlightStart),
      highlightEnd: Math.max(0, highlightStart) + keyToken.raw.length,
      previewText: keyToken.value,
    });
  }
  return matches;
}

function matchKeyMaterialRead(text) {
  return scanCommandSegments(text, SETS.readCommands, { includeInterpreters: true });
}

function matchKeyMaterialCopy(text) {
  return scanCommandSegments(text, SETS.copyCommands);
}

function matchSecretAssignment(text, settings) {
  const matches = [];
  for (const raw of execAll(REGEX.secretAssignment, text)) {
    const doubleQuoted = raw.groups[0];
    const singleQuoted = raw.groups[1];
    const quoted = typeof doubleQuoted === 'string' || typeof singleQuoted === 'string';
    const value = quoted ? (typeof doubleQuoted === 'string' ? doubleQuoted : singleQuoted) : raw.groups[2];
    if (!validateAssignmentValue(value, quoted, settings)) continue;

    const matchText = raw.matchText;
    let highlightStart = matchText.lastIndexOf(value);
    if (highlightStart < 0) highlightStart = 0;
    matches.push({
      index: raw.index,
      matchText,
      highlightStart,
      highlightEnd: highlightStart + value.length,
      previewText: value,
      secretText: value,
    });
  }
  return matches;
}

function matchApiTokenFormats(text, settings) {
  const disabled = new Set(Array.isArray(settings?.disabledDetectors) ? settings.disabledDetectors : []);
  const found = [];
  let lowerText = null;
  for (const plan of TOKEN_DETECTOR_PLANS) {
    if (disabled.has(plan.detector.id)) continue;
    if (plan.anchors !== null) {
      const hay = plan.caseInsensitive ? (lowerText ?? (lowerText = text.toLowerCase())) : text;
      let hitAnchor = false;
      for (let i = 0; i < plan.anchors.length; i += 1) {
        if (hay.includes(plan.anchors[i])) {
          hitAnchor = true;
          break;
        }
      }
      if (!hitAnchor) continue;
    }
    for (const raw of execAll(plan.regexp, text)) {
      const value = plan.valueGroup === 0 ? raw.matchText : raw.groups[plan.valueGroup - 1];
      if (typeof value !== 'string' || value.length === 0) continue;
      if (!validateTokenValue(plan.detector, value, plan)) continue;
      if (plan.contextRegexp !== null) {
        const start = Math.max(0, raw.index - 80);
        const end = Math.min(text.length, raw.index + raw.matchText.length + 80);
        if (!plan.contextRegexp.test(text.slice(start, end))) continue;
      }
      let highlightStart = plan.valueGroup === 0 ? 0 : raw.matchText.indexOf(value);
      if (highlightStart < 0) highlightStart = 0;
      found.push({
        index: raw.index,
        matchText: raw.matchText,
        highlightStart,
        highlightEnd: highlightStart + value.length,
        previewText: value,
        secretText: value,
        detector: plan.detector,
      });
    }
  }
  found.sort((left, right) => left.index - right.index);
  const matches = [];
  let reached = -1;
  for (const candidate of found) {
    if (candidate.index < reached) continue;
    matches.push(candidate);
    reached = candidate.index + candidate.matchText.length;
  }
  return matches;
}

function matchUriEmbeddedCredentials(text, settings) {
  if (!text.includes('://') || !text.includes('@')) return [];
  const matches = [];
  for (const raw of execAll(REGEX.uriEmbeddedCredentials, text)) {
    const password = raw.groups[0];
    const host = raw.groups[1];
    if (typeof host === 'string' && isAllowlistedUriHost(host)) continue;
    if (!validateUriPassword(password, settings)) continue;

    const matchText = raw.matchText;
    let highlightStart = matchText.lastIndexOf(password);
    if (highlightStart < 0) highlightStart = 0;
    matches.push({
      index: raw.index,
      matchText,
      highlightStart,
      highlightEnd: highlightStart + password.length,
      previewText: password,
      secretText: password,
    });
  }
  return matches;
}

function createFixedStringMatcher(literals) {
  const list = literals.filter((literal) => typeof literal === 'string' && literal.length > 0);
  return (text) => {
    const matches = [];
    for (const literal of list) {
      const step = Math.max(1, literal.length);
      let from = 0;
      for (;;) {
        const index = text.indexOf(literal, from);
        if (index === -1) break;
        matches.push({
          index,
          matchText: literal,
          highlightStart: 0,
          highlightEnd: literal.length,
          previewText: literal,
          secretText: literal,
        });
        from = index + step;
      }
    }
    matches.sort((left, right) => left.index - right.index);
    return matches;
  };
}

function createCustomPatternMatcher(regexps) {
  const list = regexps.filter((regexp) => regexp instanceof RegExp);
  return (text) => {
    const matches = [];
    for (const regexp of list) {
      for (const match of execAll(regexp, text)) {
        matches.push({
          index: match.index,
          matchText: match.matchText,
          highlightStart: 0,
          highlightEnd: match.matchText.length,
          secretText: match.matchText,
        });
      }
    }
    matches.sort((left, right) => left.index - right.index);
    return matches;
  };
}

function compileUserRegex(source, where, flags) {
  let patternSource;
  let effectiveFlags = flags;
  if (source instanceof RegExp) {
    patternSource = source.source;
    const needed = typeof flags === 'string' && flags.includes('g') && !source.flags.includes('g') ? 'g' : '';
    effectiveFlags = `${source.flags}${needed}`;
  } else if (typeof source === 'string') {
    patternSource = source;
  } else {
    throw new TypeError(
      `dsh-content-guard: invalid regex in ${where}: expected string, got ${source === null ? 'null' : typeof source}`,
    );
  }
  if (patternSource.length > MAX_USER_PATTERN_LENGTH) {
    throw new Error(
      `dsh-content-guard: unsafe pattern in ${where}: length ${patternSource.length} exceeds ${MAX_USER_PATTERN_LENGTH}`,
    );
  }
  if (hasNestedQuantifier(patternSource)) {
    throw new Error(
      `dsh-content-guard: unsafe pattern in ${where}: nested quantifiers may cause catastrophic backtracking`,
    );
  }
  try {
    return new RegExp(patternSource, effectiveFlags);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`dsh-content-guard: invalid regex in ${where} ${JSON.stringify(patternSource)}: ${detail}`);
  }
}

function compileGlob(glob) {
  const source = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${source}$`, 'i');
}

function testFileName(name, matchers) {
  if (typeof name !== 'string' || name.length === 0) return false;
  if (matchers.some((matcher) => matcher.test(name))) return true;
  const baseName = name.split(/[\\/]/).pop() ?? '';
  return baseName.length > 0 && baseName !== name && matchers.some((matcher) => matcher.test(baseName));
}

function normalizeRuleOverrides(value) {
  if (!isPlainObject(value)) return {};
  const overrides = {};
  for (const [key, action] of Object.entries(value)) {
    if (typeof key !== 'string' || key.length === 0) continue;
    if (action !== 'ask' && action !== 'redact' && action !== 'block' && action !== 'off') continue;
    overrides[key] = action;
  }
  return overrides;
}

function validateSettings(cfg) {
  const unknown = Object.keys(cfg).filter((key) => !Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key));
  if (unknown.length > 0) throw new Error(`content-guard: unknown config key(s): ${unknown.join(', ')}`);

  const typeOf = (key, expected, message) => {
    const value = cfg[key];
    if (value === undefined || value === null) return null;
    if (typeof value !== expected) throw new Error(`content-guard: ${message}`);
    return value;
  };
  const enumOf = (key, allowed, message) => {
    const value = typeOf(key, 'string', message);
    if (value !== null && !allowed.includes(value)) throw new Error(`content-guard: ${message}`);
  };
  const intInRange = (key, min, max) => {
    const value = cfg[key];
    if (value === undefined || value === null) return;
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(`content-guard: ${key} must be an integer between ${min} and ${max}`);
    }
  };

  enumOf('mode', ['ask', 'block', 'redact'], 'mode must be "ask", "block" or "redact"');
  enumOf('remember', ['session', 'turn', 'never'], 'remember must be "session", "turn" or "never"');
  enumOf('sensitivity', SENSITIVITY_LEVELS, `sensitivity must be "strict", "standard" or "relaxed"`);
  enumOf('showMatchedContent', ['popup', 'both', 'none'], 'showMatchedContent must be "popup", "both" or "none"');
  enumOf('locale', ['zh', 'en'], 'locale must be "zh" or "en"');

  // timeoutMs: 0 = 不超时（一直等待人工确认）；>0 = 旧版超时自动拒绝（5000–600000）。
  if (cfg.timeoutMs !== undefined && cfg.timeoutMs !== null) {
    if (!Number.isInteger(cfg.timeoutMs) || (cfg.timeoutMs !== 0 && (cfg.timeoutMs < 5000 || cfg.timeoutMs > 600000))) {
      throw new Error('content-guard: timeoutMs must be 0 (wait for manual approval) or an integer between 5000 and 600000');
    }
  }
  intInRange('excerptChars', EXCERPT_LIMITS.excerptChars.min, EXCERPT_LIMITS.excerptChars.max);
  intInRange('maxHighlightChars', EXCERPT_LIMITS.maxHighlightChars.min, EXCERPT_LIMITS.maxHighlightChars.max);
  intInRange('maxPromptFindings', EXCERPT_LIMITS.maxPromptFindings.min, EXCERPT_LIMITS.maxPromptFindings.max);
  if (cfg.maxFileScanBytes !== undefined && cfg.maxFileScanBytes !== null) {
    if (!Number.isInteger(cfg.maxFileScanBytes) || cfg.maxFileScanBytes < 1024) {
      throw new Error('content-guard: maxFileScanBytes must be an integer >= 1024');
    }
  }

  if (cfg.scanRoles !== undefined && cfg.scanRoles !== null) {
    if (!Array.isArray(cfg.scanRoles)) {
      throw new Error('content-guard: scanRoles must be an array of role strings');
    }
    for (const role of cfg.scanRoles) {
      if (!ALLOWED_SCAN_ROLES.includes(role)) {
        throw new Error(`content-guard: scanRoles contains unsupported role ${JSON.stringify(role)}`);
      }
    }
  }

  const detectorIds = new Set(TOKEN_DETECTOR_PLANS.map((plan) => plan.detector.id));
  if (cfg.disabledDetectors !== undefined && cfg.disabledDetectors !== null) {
    if (!Array.isArray(cfg.disabledDetectors)) {
      throw new Error('content-guard: disabledDetectors must be an array of detector ids');
    }
    for (const id of cfg.disabledDetectors) {
      if (typeof id !== 'string' || !detectorIds.has(id)) {
        throw new Error(`content-guard: disabledDetectors contains unknown detector ${JSON.stringify(id)}`);
      }
    }
  }

  for (const key of ['blockedStrings', 'blockedPatterns', 'allowedPatterns', 'allowedStrings', 'extraFileNames', 'disabledRules']) {
    const value = cfg[key];
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item !== '')) {
      throw new Error(`content-guard: ${key} must be an array of non-empty strings`);
    }
  }

  const overrides = cfg.ruleOverrides;
  if (overrides !== undefined && overrides !== null) {
    if (!isPlainObject(overrides)) {
      throw new Error('content-guard: ruleOverrides must be an object mapping ruleId to "ask", "redact", "block" or "off"');
    }
    for (const [ruleId, action] of Object.entries(overrides)) {
      if (action !== 'ask' && action !== 'redact' && action !== 'block' && action !== 'off') {
        throw new Error(`content-guard: ruleOverrides["${ruleId}"] must be "ask", "redact", "block" or "off", got ${JSON.stringify(action)}`);
      }
    }
  }
}

export function normalizeSettings(config, options = {}) {
  const strict = options?.strict === true;
  const cfg = isPlainObject(config)
    ? config
    : strict
      ? config === null || config === undefined
        ? {}
        : { ...config }
      : {};
  if (strict) validateSettings(cfg);
  const defaults = DEFAULT_SETTINGS;

  const scanRoles = Array.isArray(cfg.scanRoles)
    ? cfg.scanRoles.filter((role) => typeof role === 'string' && ALLOWED_SCAN_ROLES.includes(role))
    : [...defaults.scanRoles];

  const maxFileScanBytes =
    Number.isFinite(cfg.maxFileScanBytes) && cfg.maxFileScanBytes > 0
      ? Math.floor(cfg.maxFileScanBytes)
      : defaults.maxFileScanBytes;

  const timeoutMs = normalizeTimeout(cfg.timeoutMs, defaults.timeoutMs);

  return {
    enabled: boolSetting(cfg, 'enabled'),
    mode: cfg.mode === 'block' || cfg.mode === 'ask' || cfg.mode === 'redact' ? cfg.mode : defaults.mode,
    timeoutMs,
    remember: ['session', 'turn', 'never'].includes(cfg.remember) ? cfg.remember : defaults.remember,
    sensitivity: SENSITIVITY_LEVELS.includes(cfg.sensitivity) ? cfg.sensitivity : defaults.sensitivity,
    ruleOverrides: normalizeRuleOverrides(cfg.ruleOverrides),
    showMatchedContent: ['popup', 'both', 'none'].includes(cfg.showMatchedContent)
      ? cfg.showMatchedContent
      : defaults.showMatchedContent,
    excerptChars: clampInt(
      cfg.excerptChars,
      EXCERPT_LIMITS.excerptChars.min,
      EXCERPT_LIMITS.excerptChars.max,
      defaults.excerptChars,
    ),
    maxHighlightChars: clampInt(
      cfg.maxHighlightChars,
      EXCERPT_LIMITS.maxHighlightChars.min,
      EXCERPT_LIMITS.maxHighlightChars.max,
      defaults.maxHighlightChars,
    ),
    maxPromptFindings: clampInt(
      cfg.maxPromptFindings,
      EXCERPT_LIMITS.maxPromptFindings.min,
      EXCERPT_LIMITS.maxPromptFindings.max,
      defaults.maxPromptFindings,
    ),
    scanRoles,
    scanSystem: boolSetting(cfg, 'scanSystem'),
    scanReasoning: boolSetting(cfg, 'scanReasoning'),
    scanToolCallArguments: boolSetting(cfg, 'scanToolCallArguments'),
    scanFileContents: boolSetting(cfg, 'scanFileContents'),
    maxFileScanBytes,
    skipAuxiliaryCalls: boolSetting(cfg, 'skipAuxiliaryCalls'),
    disabledDetectors: Array.isArray(cfg.disabledDetectors)
      ? cfg.disabledDetectors.filter((id) => TOKEN_DETECTOR_PLANS.some((plan) => plan.detector.id === id))
      : [],
    blockedStrings: stringArray(cfg.blockedStrings),

    blockedPatterns: Array.isArray(cfg.blockedPatterns) ? [...cfg.blockedPatterns] : [],

    allowedPatterns: Array.isArray(cfg.allowedPatterns) ? [...cfg.allowedPatterns] : [],
    allowedStrings: stringArray(cfg.allowedStrings),
    extraFileNames: stringArray(cfg.extraFileNames),
    disableDefaultFileNames: boolSetting(cfg, 'disableDefaultFileNames'),
    disabledRules: stringArray(cfg.disabledRules),
    failClosedOnError: boolSetting(cfg, 'failClosedOnError'),
    locale: cfg.locale === 'en' ? 'en' : 'zh',
  };
}

function isRuleDisabled(disabledRules, ruleId, category) {
  return disabledRules.includes(ruleId) || disabledRules.includes(category);
}

function isRuleEnabled(settings, ruleId, meta) {
  const override = settings.ruleOverrides[ruleId];
  if (override === 'off') return false;
  if (override === 'ask' || override === 'redact' || override === 'block') return true;
  if (isRuleDisabled(settings.disabledRules, ruleId, meta.category)) return false;
  const allowedConfidences = SENSITIVITY_PRESETS[settings.sensitivity] ?? SENSITIVITY_PRESETS.standard;
  return allowedConfidences.includes(meta.confidence);
}

export function resolveRuleAction(settings, ruleId) {
  const override = settings?.ruleOverrides?.[ruleId];
  if (override === 'ask' || override === 'redact' || override === 'block') return override;
  const mode = settings?.mode;
  return mode === 'block' || mode === 'redact' ? mode : 'ask';
}

const TEXT_MATCHERS = {
  'private-key-pem': matchPrivateKeyPem,
  'key-material-read': matchKeyMaterialRead,
  'secret-assignment': matchSecretAssignment,
  'api-token-formats': matchApiTokenFormats,
  'uri-embedded-credentials': matchUriEmbeddedCredentials,
  'key-material-copy': matchKeyMaterialCopy,
};

const FILE_MATCHERS = {
  'file-content-private-key': matchPrivateKeyPem,
  'api-token-formats': matchApiTokenFormats,
  'uri-embedded-credentials': matchUriEmbeddedCredentials,
  'file-content-secret': matchSecretAssignment,
};

function buildFileNameRule(settings, ruleId) {
  const exclusionGlobs = PUBLIC_FILE_NAME_EXCLUDES.map((glob) => compileGlob(glob));
  let globs = [];
  if (ruleId === 'sensitive-file-name') {
    if (!settings.disableDefaultFileNames) globs = globs.concat(SENSITIVE_FILE_NAME_GLOBS);
    globs = globs.concat(settings.extraFileNames);
  } else if (ruleId === 'likely-key-file-name') {
    if (!settings.disableDefaultFileNames) globs = globs.concat(LIKELY_KEY_FILE_NAME_GLOBS);
  }
  if (globs.length === 0) return null;
  const globMatchers = globs.map((glob) => compileGlob(glob));
  return (name) => {
    if (testFileName(name, exclusionGlobs)) return false;
    return testFileName(name, globMatchers);
  };
}

export function compilePlan(config) {
  const settings = normalizeSettings(config);

  const blockedPatternRegexps = settings.blockedPatterns.map((source, index) =>
    compileUserRegex(source, `blockedPatterns[${index}]`, 'g'),
  );
  settings.allowedPatterns = settings.allowedPatterns.map((source, index) =>
    compileUserRegex(source, `allowedPatterns[${index}]`, ''),
  );

  const customMatchers = {};
  if (settings.blockedStrings.length > 0) {
    customMatchers['fixed-string'] = createFixedStringMatcher(settings.blockedStrings);
  }
  if (blockedPatternRegexps.length > 0) {
    customMatchers['custom-pattern'] = createCustomPatternMatcher(blockedPatternRegexps);
  }

  const textRules = [];
  for (const ruleId of TEXT_RULE_ORDER) {
    const meta = RULE_META[ruleId];
    if (!meta) continue;
    if (!isRuleEnabled(settings, ruleId, meta)) continue;
    const matcher = TEXT_MATCHERS[ruleId] ?? customMatchers[ruleId];
    if (typeof matcher !== 'function') continue;
    textRules.push({
      id: ruleId,
      category: meta.category,
      confidence: meta.confidence,
      requiresContentMatch: meta.contentRequired === true,
      match: matcher,
    });
  }

  const fileRules = [];
  for (const ruleId of FILE_RULE_ORDER) {
    const meta = RULE_META[ruleId];
    if (!meta) continue;
    if (!isRuleEnabled(settings, ruleId, meta)) continue;
    const matcher = FILE_MATCHERS[ruleId] ?? customMatchers[ruleId];
    if (typeof matcher !== 'function') continue;
    fileRules.push({
      id: ruleId,
      category: meta.category,
      confidence: meta.confidence,
      requiresContentMatch: meta.contentRequired === true,
      match: matcher,
    });
  }

  const fileNameRules = [];
  for (const ruleId of FILE_NAME_RULE_ORDER) {
    const meta = RULE_META[ruleId];
    if (!meta) continue;
    if (!isRuleEnabled(settings, ruleId, meta)) continue;
    const test = buildFileNameRule(settings, ruleId);
    if (typeof test !== 'function') continue;
    fileNameRules.push({
      id: ruleId,
      category: meta.category,
      confidence: meta.confidence,
      contentRequired: meta.contentRequired === true,
      test,
    });
  }

  const detectors = TOKEN_DETECTOR_PLANS.map((plan) => plan.detector.id).filter(
    (id) => !settings.disabledDetectors.includes(id),
  );

  return { textRules, fileRules, fileNameRules, detectors, settings };
}

function isExempt(plan, matchText) {
  if (typeof matchText !== 'string' || matchText.length === 0) return false;
  const settings = plan.settings ?? {};
  for (const allowed of settings.allowedStrings ?? []) {
    if (allowed.length > 0 && matchText.includes(allowed)) return true;
  }
  for (const regexp of settings.allowedPatterns ?? []) {
    if (regexp instanceof RegExp && regexp.test(matchText)) return true;
  }
  return false;
}

function foldControls(value) {
  if (typeof value !== 'string' || value.length === 0) return '';
  return value
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, ' ');
}

function lineNumberAt(text, index) {
  if (typeof text !== 'string' || text.length === 0) return 1;
  let line = 1;
  const limit = Math.min(index, text.length);
  for (let i = 0; i < limit; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function mapTruncatedOffset(offset, headLength, tailStart, fullLength) {
  if (offset <= headLength) return offset;
  if (offset >= tailStart) return headLength + 1 + (offset - tailStart);
  return headLength;
}

function truncateMatched(matched, highlightStart, highlightEnd, maxHighlightChars) {
  if (matched.length <= maxHighlightChars) return { matched, highlightStart, highlightEnd, truncated: false };
  const headLength = Math.max(1, Math.ceil(((maxHighlightChars - 1) * 2) / 3));
  const tailLength = Math.max(0, maxHighlightChars - 1 - headLength);
  const tailStart = matched.length - tailLength;
  const mappedStart = mapTruncatedOffset(highlightStart, headLength, tailStart, matched.length);
  let mappedEnd = mapTruncatedOffset(highlightEnd, headLength, tailStart, matched.length);
  if (mappedEnd < mappedStart) mappedEnd = mappedStart;
  const tail = tailLength > 0 ? matched.slice(tailStart) : '';
  return {
    matched: `${matched.slice(0, headLength)}…${tail}`,
    highlightStart: mappedStart,
    highlightEnd: mappedEnd,
    truncated: true,
  };
}

export function buildExcerpt(text, match, options = {}) {
  if (typeof text !== 'string' || text.length === 0) return null;
  if (!isPlainObject(match)) return null;
  if (!Number.isInteger(match.index) || match.index < 0 || match.index > text.length) return null;
  const matchText = typeof match.matchText === 'string' ? match.matchText : '';
  if (matchText.length === 0) return null;

  const excerptChars = clampInt(
    options?.excerptChars,
    EXCERPT_LIMITS.excerptChars.min,
    EXCERPT_LIMITS.excerptChars.max,
    EXCERPT_LIMITS.excerptChars.default,
  );
  const maxHighlightChars = clampInt(
    options?.maxHighlightChars,
    EXCERPT_LIMITS.maxHighlightChars.min,
    EXCERPT_LIMITS.maxHighlightChars.max,
    EXCERPT_LIMITS.maxHighlightChars.default,
  );

  const start = match.index;
  const end = Math.min(text.length, start + matchText.length);
  const rawMatched = text.slice(start, end);
  if (rawMatched.length === 0) return null;

  const highlightStartInMatch = clampInt(match.highlightStart, 0, rawMatched.length, 0);
  const highlightEndInMatch = clampInt(match.highlightEnd, highlightStartInMatch, rawMatched.length, rawMatched.length);
  let foldedBefore = foldControls(rawMatched.slice(0, highlightStartInMatch));
  let foldedHit = foldControls(rawMatched.slice(highlightStartInMatch, highlightEndInMatch));
  let foldedAfter = foldControls(rawMatched.slice(highlightEndInMatch));

  if (foldedHit.length === 0 && foldedBefore.length + foldedAfter.length > 0) {
    foldedBefore = '';
    foldedHit = foldControls(rawMatched);
    foldedAfter = '';
  }
  let matched = foldedBefore + foldedHit + foldedAfter;
  let highlightStart = foldedBefore.length;
  let highlightEnd = foldedBefore.length + foldedHit.length;
  let truncated = false;

  const truncatedResult = truncateMatched(matched, highlightStart, highlightEnd, maxHighlightChars);
  matched = truncatedResult.matched;
  highlightStart = truncatedResult.highlightStart;
  highlightEnd = truncatedResult.highlightEnd;
  truncated = truncatedResult.truncated;
  highlightStart = clampInt(highlightStart, 0, matched.length, 0);
  highlightEnd = clampInt(highlightEnd, highlightStart, matched.length, matched.length);

  const beforeStart = Math.max(0, start - excerptChars);
  const rawPrefix = text.slice(beforeStart, start);
  const rawSuffix = text.slice(end, Math.min(text.length, end + excerptChars));
  const prefix = `${beforeStart > 0 ? '…' : ''}${foldControls(rawPrefix)}`;
  const suffix = `${foldControls(rawSuffix)}${end + excerptChars < text.length ? '…' : ''}`;

  return {
    prefix,
    matched,
    suffix,
    line: lineNumberAt(text, start),
    truncated,
    highlightStart,
    highlightEnd,
  };
}

function messageIdOf(message, index) {
  const id = message && message.id;
  return typeof id === 'string' && id.length > 0 ? id : `req:${index}`;
}

function shouldScanRole(role, settings) {
  if (role === 'system') return settings.scanSystem === true;
  if (typeof role !== 'string' || role.length === 0) return false;
  const scanRoles = Array.isArray(settings.scanRoles) ? settings.scanRoles : DEFAULT_SETTINGS.scanRoles;
  return scanRoles.includes(role);
}

function makeFinding(rule, kind, role, messageId, messageIndex, blockIndex, text, match, fileName, settings) {
  const where = { kind, role, messageId, blockIndex };
  if (Number.isInteger(messageIndex)) where.messageIndex = messageIndex;
  const finding = {
    ruleId: rule.id,
    category: rule.category,
    confidence: rule.confidence ?? 'high',
    requiresContentMatch: rule.requiresContentMatch === true || rule.contentRequired === true,
    where,
    preview: maskPreview(match?.previewText ?? match?.matchText ?? ''),
    excerpt: buildExcerpt(text, match, {
      excerptChars: settings?.excerptChars,
      maxHighlightChars: settings?.maxHighlightChars,
    }),
  };
  const secretText = typeof match?.secretText === 'string' ? match.secretText : '';
  if (secretText.length > 0) {
    finding.valueHash = createHash('sha256').update(secretText).digest('hex').slice(0, 16);
  } else if (typeof fileName === 'string' && fileName.length > 0) {
    finding.valueHash = createHash('sha256').update(`file:${fileName}`).digest('hex').slice(0, 16);
  }
  if (match?.detector && typeof match.detector === 'object') {
    finding.detector = match.detector.id;
    if (match.detector.label) finding.detectorLabel = match.detector.label;
  }
  if (typeof fileName === 'string' && fileName.length > 0) finding.fileName = fileName;
  return finding;
}

function findingKey(ruleId, kind, messageId, blockIndex) {
  return `${ruleId}\u0000${kind}\u0000${messageId}\u0000${blockIndex}`;
}

function stripAnsiAndZeroWidth(text) {
  if (!ANSI_OR_ZERO_WIDTH_TEST.test(text)) return null;
  let clean = '';
  const map = [];
  let cursor = 0;
  ANSI_AND_ZERO_WIDTH_RE.lastIndex = 0;
  let match;
  while ((match = ANSI_AND_ZERO_WIDTH_RE.exec(text)) !== null) {
    for (let i = cursor; i < match.index; i += 1) {
      clean += text[i];
      map.push(i);
    }
    cursor = match.index + match[0].length;
  }
  for (let i = cursor; i < text.length; i += 1) {
    clean += text[i];
    map.push(i);
  }
  map.push(text.length);
  ANSI_AND_ZERO_WIDTH_RE.lastIndex = 0;
  return clean.length === text.length ? null : { text: clean, map };
}

function mapMatchToOriginal(match, normalized) {
  if (!normalized) return match;
  const origStart = normalized.map[match.index] ?? match.index;
  const cleanEnd = Math.min(normalized.text.length, match.index + match.matchText.length);
  const origEnd = normalized.map[cleanEnd] ?? origStart + match.matchText.length;
  const origMatchText = match.matchText;
  const origLength = Math.max(1, origEnd - origStart);
  const origHighlightStart = Number.isInteger(match.highlightStart)
    ? Math.max(0, (normalized.map[match.index + match.highlightStart] ?? origStart) - origStart)
    : 0;
  const cleanHighlightEnd = Number.isInteger(match.highlightEnd)
    ? Math.min(normalized.text.length, match.index + match.highlightEnd)
    : cleanEnd;
  const origHighlightEnd = Math.min(
    origLength,
    Math.max(origHighlightStart, (normalized.map[cleanHighlightEnd] ?? origEnd) - origStart),
  );
  return {
    ...match,
    index: origStart,
    matchText: origMatchText,
    __origSpanLength: origLength,
    highlightStart: origHighlightStart,
    highlightEnd: origHighlightEnd,
  };
}

function findAllMatches(plan, rule, text, maxPerRule = MAX_MATCHES_PER_RULE_PER_BLOCK) {
  const matches = rule.match(text, plan.settings ?? {});
  if (!Array.isArray(matches)) return [];
  const results = [];
  const seenValues = new Set();
  for (const match of matches) {
    if (!match || typeof match !== 'object') continue;
    const matchText = typeof match.matchText === 'string' ? match.matchText : '';
    if (matchText.length === 0) continue;
    if (isExempt(plan, matchText)) continue;
    const secretText = typeof match.secretText === 'string' && match.secretText.length > 0 ? match.secretText : matchText;
    const valueHash = createHash('sha256').update(secretText).digest('hex').slice(0, 16);
    const dedupeKey = `${match.detector?.id ?? ''}\u0000${valueHash}`;
    if (seenValues.has(dedupeKey)) continue;
    seenValues.add(dedupeKey);
    results.push(match);
    if (results.length >= maxPerRule) break;
  }
  return results;
}

function makeFindingFromView(rule, kind, role, messageId, messageIndex, blockIndex, subject, normalized, rawMatch, fileName, settings) {
  if (!normalized) {
    return makeFinding(rule, kind, role, messageId, messageIndex, blockIndex, subject, rawMatch, fileName, settings);
  }
  const mapped = mapMatchToOriginal(rawMatch, normalized);
  const origSlice = subject.slice(mapped.index, mapped.index + (mapped.__origSpanLength ?? mapped.matchText.length));
  return makeFinding(
    rule,
    kind,
    role,
    messageId,
    messageIndex,
    blockIndex,
    subject,
    { ...mapped, matchText: origSlice },
    fileName,
    settings,
  );
}

function scanTextRules(findings, seen, plan, text, kind, role, messageId, messageIndex, blockIndex, options) {
  if (typeof text !== 'string' || text.length === 0) return;
  const settings = plan.settings ?? {};
  const truncated = text.length > TEXT_SCAN_LIMIT;
  const subject = truncated ? text.slice(0, TEXT_SCAN_LIMIT) : text;
  if (truncated) {
    options?.onTruncated?.({ kind, limit: TEXT_SCAN_LIMIT, actual: text.length });
  }
  const normalized = stripAnsiAndZeroWidth(subject);
  const scanTarget = normalized ? normalized.text : subject;
  for (const rule of plan.textRules ?? []) {
    const matches = findAllMatches(plan, rule, scanTarget);
    for (const match of matches) {
      const finding = makeFindingFromView(rule, kind, role, messageId, messageIndex, blockIndex, subject, normalized, match, undefined, settings);
      const valueKey = finding.valueHash ?? `${finding.ruleId}:${match.index}`;
      const key = `${findingKey(rule.id, kind, messageId, blockIndex)}\u0000${finding.detector ?? ''}\u0000${valueKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push(finding);
    }
  }
}

function scanFileRules(findings, seen, plan, text, refInfo) {
  if (typeof text !== 'string' || text.length === 0) return;
  const settings = plan.settings ?? {};
  const normalized = stripAnsiAndZeroWidth(text);
  const scanTarget = normalized ? normalized.text : text;
  for (const rule of plan.fileRules ?? []) {
    const matches = findAllMatches(plan, rule, scanTarget);
    for (const match of matches) {
      const finding = makeFindingFromView(
        rule,
        'file-content',
        refInfo.role,
        refInfo.messageId,
        refInfo.messageIndex,
        refInfo.blockIndex,
        text,
        normalized,
        match,
        refInfo.fileName,
        settings,
      );
      const valueKey = finding.valueHash ?? `${finding.ruleId}:${match.index}`;
      const key = `${findingKey(rule.id, 'file-content', refInfo.messageId, refInfo.blockIndex)}\u0000${finding.detector ?? ''}\u0000${valueKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push(finding);
    }
  }
}

function scanFileNameRules(findings, seen, plan, name, role, messageId, messageIndex, blockIndex) {
  if (typeof name !== 'string' || name.length === 0) return;
  const settings = plan.settings ?? {};
  for (const rule of plan.fileNameRules ?? []) {
    const key = findingKey(rule.id, 'file-name', messageId, blockIndex);
    if (seen.has(key)) continue;
    if (!rule.test(name)) continue;
    seen.add(key);
    const match = { index: 0, matchText: name, highlightStart: 0, highlightEnd: name.length };
    findings.push(makeFinding(rule, 'file-name', role, messageId, messageIndex, blockIndex, name, match, name, settings));
  }
}

function argumentsToText(args) {
  if (typeof args === 'string') return args;
  if (args === null || args === undefined) return '';
  try {
    return JSON.stringify(args);
  } catch {

    return '';
  }
}

export function scanMessageAt(message, plan, messageIndex, options = {}) {
  const findings = [];
  if (!isPlainObject(message) || !plan) return findings;
  const settings = plan.settings ?? DEFAULT_SETTINGS;
  const role = message.role;
  if (!shouldScanRole(role, settings)) return findings;

  const index = Number.isInteger(messageIndex) ? messageIndex : 0;
  const messageId = messageIdOf(message, index);
  const content = message.content;
  const seen = new Set();

  if (typeof content === 'string') {
    scanTextRules(findings, seen, plan, content, 'text', role, messageId, index, 0, options);
    return findings;
  }
  if (!Array.isArray(content)) return findings;

  for (let blockIndex = 0; blockIndex < content.length; blockIndex += 1) {
    const block = content[blockIndex];
    if (!isPlainObject(block)) continue;
    switch (block.type) {
      case 'text':
        scanTextRules(findings, seen, plan, block.text, 'text', role, messageId, index, blockIndex, options);
        break;
      case 'reasoning':
        if (settings.scanReasoning) {
          scanTextRules(findings, seen, plan, block.text, 'text', role, messageId, index, blockIndex, options);
        }
        break;
      case 'tool-call':
        if (settings.scanToolCallArguments) {
          scanTextRules(
            findings,
            seen,
            plan,
            argumentsToText(block.arguments),
            'text',
            role,
            messageId,
            index,
            blockIndex,
            options,
          );
        }
        break;
      case 'file': {
        const attachment = isPlainObject(block.attachment) ? block.attachment : null;
        const name = attachment && typeof attachment.name === 'string' ? attachment.name : '';
        scanFileNameRules(findings, seen, plan, name, role, messageId, index, blockIndex);
        break;
      }
      default:

        break;
    }
  }
  return findings;
}

export function scanMessages(messages, plan, options = {}) {
  const findings = [];
  if (!Array.isArray(messages) || messages.length === 0 || !plan) return findings;
  const settings = plan.settings ?? DEFAULT_SETTINGS;
  if (settings.skipAuxiliaryCalls && AUXILIARY_PURPOSES.includes(options?.purpose)) {
    return findings;
  }
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    findings.push(...scanMessageAt(messages[messageIndex], plan, messageIndex, options));
  }
  return findings;
}

export function collectFileRefs(messages, plan, options = {}) {
  const refs = [];
  if (!Array.isArray(messages) || messages.length === 0 || !plan) return refs;
  const settings = plan.settings ?? DEFAULT_SETTINGS;
  if (!settings.scanFileContents) return refs;
  if (settings.skipAuxiliaryCalls && AUXILIARY_PURPOSES.includes(options?.purpose)) {
    return refs;
  }

  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    const message = messages[messageIndex];
    if (!isPlainObject(message)) continue;
    const role = message.role;
    if (!shouldScanRole(role, settings)) continue;
    const messageId = messageIdOf(message, messageIndex);
    const content = message.content;
    if (!Array.isArray(content)) continue;

    for (let blockIndex = 0; blockIndex < content.length; blockIndex += 1) {
      const block = content[blockIndex];
      if (!isPlainObject(block) || block.type !== 'file') continue;
      const attachment = isPlainObject(block.attachment) ? block.attachment : null;
      if (!attachment) continue;
      if (attachment.attachmentId === undefined || attachment.attachmentId === null) continue;
      refs.push({
        attachmentId: attachment.attachmentId,
        name: typeof attachment.name === 'string' ? attachment.name : '',
        bytes: Number.isFinite(attachment.bytes) ? attachment.bytes : 0,
        role: typeof role === 'string' ? role : '',
        messageId,
        blockIndex,
        messageIndex,
      });
    }
  }
  return refs;
}

export function scanFileText(text, plan, refInfo = {}, options = {}) {
  const findings = [];
  if (typeof text !== 'string' || text.length === 0 || !plan) return findings;
  const settings = plan.settings ?? DEFAULT_SETTINGS;
  if (!settings.scanFileContents) return findings;
  if ((plan.fileRules ?? []).length === 0) return findings;

  const maxFileScanBytes = Number.isFinite(settings.maxFileScanBytes)
    ? settings.maxFileScanBytes
    : DEFAULT_SETTINGS.maxFileScanBytes;
  const truncated = text.length > maxFileScanBytes;
  const scanText = truncated ? text.slice(0, maxFileScanBytes) : text;
  const info = {
    role: typeof refInfo?.role === 'string' && refInfo.role.length > 0 ? refInfo.role : 'user',
    messageId:
      typeof refInfo?.messageId === 'string' && refInfo.messageId.length > 0
        ? refInfo.messageId
        : 'req:0',
    messageIndex: Number.isInteger(refInfo?.messageIndex) ? refInfo.messageIndex : undefined,
    blockIndex: Number.isInteger(refInfo?.blockIndex) ? refInfo.blockIndex : 0,
    fileName:
      typeof refInfo?.name === 'string' && refInfo.name.length > 0
        ? refInfo.name
        : typeof refInfo?.fileName === 'string' && refInfo.fileName.length > 0
          ? refInfo.fileName
          : undefined,
  };
  if (truncated) {
    options?.onTruncated?.({ kind: 'file-content', limit: maxFileScanBytes, actual: text.length, fileName: info.fileName });
  }

  const seen = new Set();
  scanFileRules(findings, seen, plan, scanText, info);
  return findings;
}

export function maskPreview(text) {
  if (text === null || text === undefined) return '';
  const normalized = String(text)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.length === 0) return '';
  const chars = Array.from(normalized);
  if (chars.length <= 4) return '…';
  const headLength = chars.length >= 16 ? 4 : 2;
  const tailLength = chars.length >= 16 ? 4 : 2;
  const head = chars.slice(0, headLength).join('');
  const tail = chars.slice(chars.length - tailLength).join('');
  return `${head}…${tail}`;
}

export function fingerprintFindings(findings) {
  const rows = [];
  for (const finding of Array.isArray(findings) ? findings : []) {
    if (!isPlainObject(finding)) continue;
    const where = isPlainObject(finding.where) ? finding.where : {};
    const valueKey =
      typeof finding.valueHash === 'string' && finding.valueHash.length > 0
        ? finding.valueHash
        : [typeof where.messageId === 'string' ? where.messageId : '', Number.isInteger(where.blockIndex) ? where.blockIndex : 0].join(':');
    rows.push([
      typeof finding.ruleId === 'string' ? finding.ruleId : '',
      typeof finding.detector === 'string' ? finding.detector : '',
      typeof where.kind === 'string' ? where.kind : '',
      valueKey,
      typeof finding.fileName === 'string' ? finding.fileName : '',
    ]);
  }
  rows.sort((left, right) => {
    const leftKey = JSON.stringify(left);
    const rightKey = JSON.stringify(right);
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

function sanitizeDisclosure(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function messageIndexText(where) {
  if (Number.isInteger(where?.messageIndex)) return `#${where.messageIndex}`;
  const messageId = sanitizeDisclosure(where?.messageId, 80);
  const fallback = /^req:(\d+)$/.exec(messageId);
  if (fallback) return `#${fallback[1]}`;
  return messageId.length > 0 ? `#${messageId}` : '#?';
}

function locationLabel(finding, lang) {
  const where = isPlainObject(finding.where) ? finding.where : {};
  const role = typeof where.role === 'string' ? where.role : '';
  const roleLabel =
    ROLE_LABELS[role]?.[lang] ?? (role.length > 0 ? `${role} message` : lang === 'zh' ? '未知角色' : 'unknown role');
  let label = `${roleLabel} ${messageIndexText(where)}`;
  const fileName = sanitizeDisclosure(finding.fileName, 120);
  if (fileName.length > 0) {
    label += lang === 'zh' ? `，文件 ${fileName}` : `, file ${fileName}`;
  }
  return label;
}

function ruleLabelOf(finding, lang) {
  const meta = RULE_META[finding.ruleId];
  const base = meta?.label?.[lang] ?? (typeof finding.ruleId === 'string' ? finding.ruleId : '');
  const detector = isPlainObject(finding.detectorLabel) ? finding.detectorLabel[lang] : '';
  return typeof detector === 'string' && detector.length > 0 ? `${base} · ${detector}` : base;
}

function buildGroups(findings, lang) {
  const groups = [];
  const groupIndex = new Map();
  for (const finding of findings) {
    if (!isPlainObject(finding)) continue;
    const ruleId = typeof finding.ruleId === 'string' ? finding.ruleId : '';
    const meta = RULE_META[ruleId];
    const category =
      typeof finding.category === 'string' && finding.category.length > 0
        ? finding.category
        : (meta?.category ?? 'custom');
    const confidence =
      typeof finding.confidence === 'string' && finding.confidence.length > 0
        ? finding.confidence
        : (meta?.confidence ?? 'high');
    const detector = typeof finding.detector === 'string' ? finding.detector : '';
    const key = `${ruleId}\u0000${detector}\u0000${category}\u0000${confidence}`;
    let group = groupIndex.get(key);
    if (!group) {
      group = {
        ruleId,
        detector,
        detectorLabel: isPlainObject(finding.detectorLabel) ? finding.detectorLabel : undefined,
        category,
        confidence,
        count: 0,
        locations: [],
      };
      groupIndex.set(key, group);
      groups.push(group);
    }
    group.count += 1;
    const location = locationLabel(finding, lang);
    if (!group.locations.includes(location)) group.locations.push(location);
  }
  return groups;
}

function formatGroup(group, lang) {
  const ruleLabel = ruleLabelOf(group, lang);
  const confidenceLabel = CONFIDENCE_LABELS[group.confidence]?.[lang] ?? group.confidence;
  const separator = lang === 'zh' ? '、' : ', ';
  const locations =
    group.locations.length > 0
      ? group.locations.join(separator)
      : lang === 'zh'
        ? '未知位置'
        : 'unknown location';
  return lang === 'zh'
    ? `- ${ruleLabel}（${confidenceLabel}）×${group.count}（${locations}）`
    : `- ${ruleLabel} (${confidenceLabel}) x${group.count} (${locations})`;
}

function renderRedacted(findings, lang) {

  const lines = [REASON_HEADER[lang]];
  for (const group of buildGroups(findings, lang)) lines.push(formatGroup(group, lang));
  return lines.join('\n');
}

function neutralizeUntrustedExcerpt(value) {
  if (typeof value !== 'string' || value.length === 0) return '';
  return value
    .replace(/\r?\n/g, ' ↵ ')
    .replaceAll(MATCHED_OPEN, '‹')
    .replaceAll(MATCHED_CLOSE, '›');
}

export function renderExcerpt(excerpt, options) {
  if (!isPlainObject(excerpt)) return '';
  const excerptChars = options.excerptChars;
  const maxHighlightChars = options.maxHighlightChars;

  let prefix = typeof excerpt.prefix === 'string' ? excerpt.prefix : '';
  let suffix = typeof excerpt.suffix === 'string' ? excerpt.suffix : '';
  if (prefix.length > excerptChars + 1) prefix = `…${prefix.slice(prefix.length - excerptChars)}`;
  if (suffix.length > excerptChars + 1) suffix = `${suffix.slice(0, excerptChars)}…`;

  let matched = typeof excerpt.matched === 'string' ? excerpt.matched : '';
  let highlightStart = Number.isInteger(excerpt.highlightStart) ? excerpt.highlightStart : 0;
  let highlightEnd = Number.isInteger(excerpt.highlightEnd) ? excerpt.highlightEnd : matched.length;

  const truncatedResult = truncateMatched(matched, highlightStart, highlightEnd, maxHighlightChars);
  matched = truncatedResult.matched;
  highlightStart = truncatedResult.highlightStart;
  highlightEnd = truncatedResult.highlightEnd;
  highlightStart = clampInt(highlightStart, 0, matched.length, 0);
  highlightEnd = clampInt(highlightEnd, highlightStart, matched.length, matched.length);
  if (highlightEnd === highlightStart && matched.length > 0) {
    highlightStart = 0;
    highlightEnd = matched.length;
  }

  const before = neutralizeUntrustedExcerpt(matched.slice(0, highlightStart));
  const hit = neutralizeUntrustedExcerpt(matched.slice(highlightStart, highlightEnd));
  const after = neutralizeUntrustedExcerpt(matched.slice(highlightEnd));
  return `${neutralizeUntrustedExcerpt(prefix)}${before}${MATCHED_OPEN}${hit}${MATCHED_CLOSE}${after}${neutralizeUntrustedExcerpt(suffix)}`;
}

function renderHighlighted(findings, lang, options) {
  const lines = [REASON_HEADER[lang]];
  const shown = findings.slice(0, options.maxFindings);
  shown.forEach((finding, index) => {
    if (!isPlainObject(finding)) return;
    const ruleLabel = ruleLabelOf(finding, lang);
    const confidenceLabel = CONFIDENCE_LABELS[finding.confidence]?.[lang] ?? (finding.confidence ?? '');
    const marker = lang === 'zh' ? (NUMBER_MARKERS[index] ?? `${index + 1}.`) : `${index + 1})`;
    const location = locationLabel(finding, lang);
    const separator = ' · ';
    lines.push(`${marker} ${ruleLabel}${separator}${confidenceLabel}${separator}${location}`);

    const where = isPlainObject(finding.where) ? finding.where : {};
    if (where.kind === 'file-name') {
      const name = sanitizeDisclosure(
        typeof finding.fileName === 'string' ? finding.fileName : (finding.excerpt?.matched ?? ''),
        200,
      );
      if (name.length > 0) {
        lines.push(
          lang === 'zh'
            ? `   文件：${MATCHED_OPEN}${name}${MATCHED_CLOSE}`
            : `   file: ${MATCHED_OPEN}${name}${MATCHED_CLOSE}`,
        );
      }
      return;
    }

    const rendered = renderExcerpt(finding.excerpt, options);
    if (rendered.length > 0) {
      lines.push(lang === 'zh' ? `   命中：${rendered}` : `   match: ${rendered}`);
    }
  });

  if (findings.length > options.maxFindings) {
    const rest = findings.length - options.maxFindings;
    lines.push(lang === 'zh' ? `另有 ${rest} 处命中未展开` : `${rest} more finding(s) not expanded`);
  }
  return lines.join('\n');
}

export function formatFindings(findings, locale = 'zh', options = {}) {
  const lang = locale === 'en' ? 'en' : 'zh';
  const list = (Array.isArray(findings) ? findings : []).filter(isPlainObject);
  const showMatchedContent = options?.showMatchedContent === true;
  const renderOptions = {
    maxFindings: clampInt(
      options?.maxFindings,
      EXCERPT_LIMITS.maxPromptFindings.min,
      EXCERPT_LIMITS.maxPromptFindings.max,
      EXCERPT_LIMITS.maxPromptFindings.default,
    ),
    maxHighlightChars: clampInt(
      options?.maxHighlightChars,
      EXCERPT_LIMITS.maxHighlightChars.min,
      EXCERPT_LIMITS.maxHighlightChars.max,
      EXCERPT_LIMITS.maxHighlightChars.default,
    ),
    excerptChars: clampInt(
      options?.excerptChars,
      EXCERPT_LIMITS.excerptChars.min,
      EXCERPT_LIMITS.excerptChars.max,
      EXCERPT_LIMITS.excerptChars.default,
    ),
  };

  const redactedZh = renderRedacted(list, 'zh');
  const redactedEn = renderRedacted(list, 'en');

  return {

    reason: lang === 'en' ? redactedEn : redactedZh,
    displayReason: {
      zh: showMatchedContent ? renderHighlighted(list, 'zh', renderOptions) : redactedZh,
      en: showMatchedContent ? renderHighlighted(list, 'en', renderOptions) : redactedEn,
    },
  };
}

export function isProbablyBinary(buffer) {
  if (buffer === null || buffer === undefined) return false;
  let bytes;
  if (buffer instanceof Uint8Array) {
    bytes = buffer;
  } else if (ArrayBuffer.isView(buffer)) {
    bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  } else if (buffer instanceof ArrayBuffer) {
    bytes = new Uint8Array(buffer);
  } else {
    return false;
  }
  if (bytes.length === 0) return false;

  const limit = Math.min(bytes.length, BINARY_SAMPLE_BYTES);
  let suspicious = 0;
  for (let i = 0; i < limit; i += 1) {
    const byte = bytes[i];
    if (byte === 0) return true;
    if (byte === 0x7f) {
      suspicious += 1;
      continue;
    }

    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0c && byte !== 0x0d) {
      suspicious += 1;
    }
  }
  if (suspicious / limit > BINARY_CONTROL_RATIO) return true;

  for (let trim = 0; trim <= 3 && trim < limit; trim += 1) {
    try {
      UTF8_DECODER.decode(bytes.subarray(0, limit - trim));
      return false;
    } catch {

    }
  }
  return true;
}

const VALUE_ONLY_REDACT_RULES = new Set([
  'secret-assignment',
  'uri-embedded-credentials',
  'api-token-formats',
]);

const PRIVATE_KEY_REDACT_RULES = new Set([
  'private-key-pem',
  'file-content-private-key',
]);

function createSlotAllocator() {
  const slots = new Map();
  let next = 1;
  return {
    allocate(tag, secretKey) {
      const mapKey = `${tag}\u0000${secretKey}`;
      let slot = slots.get(mapKey);
      if (slot === undefined) {
        slot = next;
        next += 1;
        slots.set(mapKey, slot);
      }
      return slot;
    },
  };
}

function makeRedactionToken(ruleId, detectorId, secretKey, slotAllocator) {
  const tag = detectorId ? `${ruleId}:${detectorId}` : ruleId;
  // 私钥类规则与 kubeconfig 客户端私钥绝不携带任何从明文派生的哈希或关联标识（符合 R1）。
  if (PRIVATE_KEY_REDACT_RULES.has(ruleId) || detectorId === 'kubeconfig-client-key') {
    return `[REDACTED:${tag}]`;
  }
  const slot = slotAllocator ? slotAllocator.allocate(tag, secretKey) : 1;
  return `[REDACTED:${tag}#${slot}]`;
}

function collectRedactionSpans(text, plan, options = {}) {
  const settings = plan.settings ?? {};
  const shouldRedactRule = typeof options.shouldRedactRule === 'function' ? options.shouldRedactRule : () => true;
  const shouldRedactFinding = typeof options.shouldRedactFinding === 'function' ? options.shouldRedactFinding : () => true;
  const slotAllocator = options._slotAllocator ?? createSlotAllocator();
  const role = options.role ?? 'user';
  const messageId = options.messageId ?? 'req:0';
  const messageIndex = Number.isInteger(options.messageIndex) ? options.messageIndex : undefined;
  const blockIndex = Number.isInteger(options.blockIndex) ? options.blockIndex : 0;

  const truncated = text.length > TEXT_SCAN_LIMIT;
  const subject = truncated ? text.slice(0, TEXT_SCAN_LIMIT) : text;
  const normalized = stripAnsiAndZeroWidth(subject);
  const scanTarget = normalized ? normalized.text : subject;
  const spans = [];
  const findings = [];

  for (const rule of plan.textRules ?? []) {
    if (!shouldRedactRule(rule.id)) continue;
    const rawMatches = rule.match(scanTarget, settings);
    if (!Array.isArray(rawMatches)) continue;
    for (const rawMatch of rawMatches) {
      if (!rawMatch || typeof rawMatch !== 'object') continue;
      const rawMatchText = typeof rawMatch.matchText === 'string' ? rawMatch.matchText : '';
      if (rawMatchText.length === 0) continue;
      if (isExempt(plan, rawMatchText)) continue;

      const hasSecretText = typeof rawMatch.secretText === 'string' && rawMatch.secretText.length > 0;
      const secretMaterial = hasSecretText ? rawMatch.secretText : rawMatchText;
      const internalHash = createHash('sha256')
        .update(secretMaterial)
        .digest('hex')
        .slice(0, 16);
      const detectorId = rawMatch.detector && typeof rawMatch.detector === 'object' ? rawMatch.detector.id : undefined;

      const syntheticFinding = {
        ruleId: rule.id,
        category: rule.category,
        confidence: rule.confidence ?? 'high',
        detector: detectorId,
        ...(hasSecretText ? { valueHash: internalHash } : {}),
        where: { kind: 'text', role, messageId, blockIndex, ...(messageIndex !== undefined ? { messageIndex } : {}) },
      };
      if (!shouldRedactFinding(syntheticFinding)) continue;

      const mapped = normalized ? mapMatchToOriginal(rawMatch, normalized) : rawMatch;
      const spanLen = normalized ? (mapped.__origSpanLength ?? mapped.matchText.length) : rawMatchText.length;
      const origStart = mapped.index;
      let start = origStart;
      let end = Math.min(subject.length, origStart + spanLen);

      if (VALUE_ONLY_REDACT_RULES.has(rule.id)) {
        const hs = clampInt(mapped.highlightStart, 0, spanLen, 0);
        const he = clampInt(mapped.highlightEnd, hs, spanLen, spanLen);
        if (he > hs) {
          start = origStart + hs;
          end = Math.min(subject.length, origStart + he);
        }
      }
      if (end <= start) continue;

      spans.push({
        start,
        end,
        replacement: makeRedactionToken(rule.id, detectorId, secretMaterial, slotAllocator),
      });
      findings.push(syntheticFinding);
    }
  }

  return { subject, spans, findings, tail: truncated ? text.slice(TEXT_SCAN_LIMIT) : '' };
}

function mergeRedactionSpans(spans) {
  const sorted = [...spans].sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const merged = [];
  for (const span of sorted) {
    const prev = merged.length > 0 ? merged[merged.length - 1] : null;
    if (prev && span.start < prev.end) {
      // 区间并集合并：防止重叠命中时丢弃后一个 span 导致尾部敏感内容漏脱敏。
      if (span.end > prev.end) prev.end = span.end;
      continue;
    }
    merged.push({ ...span });
  }
  return merged;
}

export function redactText(text, plan, options = {}) {
  if (typeof text !== 'string' || text.length === 0 || !plan) {
    return { text: typeof text === 'string' ? text : '', count: 0, findings: [] };
  }
  const effectiveOptions = options._slotAllocator
    ? options
    : { ...options, _slotAllocator: createSlotAllocator() };
  const { subject, spans, findings, tail } = collectRedactionSpans(text, plan, effectiveOptions);
  if (spans.length === 0) return { text, count: 0, findings: [] };

  const merged = mergeRedactionSpans(spans);

  let out = '';
  let cursor = 0;
  for (const span of merged) {
    out += subject.slice(cursor, span.start) + span.replacement;
    cursor = span.end;
  }
  out += subject.slice(cursor) + tail;
  return { text: out, count: merged.length, findings };
}

function redactJsonValue(value, plan, options) {
  if (typeof value === 'string') {
    const r = redactText(value, plan, options);
    return { value: r.text, count: r.count, findings: r.findings };
  }
  if (Array.isArray(value)) {
    let changed = false;
    let count = 0;
    const findings = [];
    const next = value.map((item) => {
      const r = redactJsonValue(item, plan, options);
      if (r.count > 0) {
        changed = true;
        count += r.count;
        findings.push(...r.findings);
        return r.value;
      }
      return item;
    });
    return { value: changed ? next : value, count, findings };
  }
  if (isPlainObject(value)) {
    let changed = false;
    let count = 0;
    const findings = [];
    const next = {};
    const outerShouldRedactRule = typeof options.shouldRedactRule === 'function' ? options.shouldRedactRule : () => true;
    for (const [k, v] of Object.entries(value)) {
      const r = redactJsonValue(v, plan, options);
      let fieldVal = r.value;
      let fieldCount = r.count;
      const fieldFindings = [...r.findings];
      if (typeof fieldVal === 'string' && fieldVal.length > 0) {
        // 对结构化 JSON 的键+值上下文执行 secret-assignment 与 api-token-formats 检查，
        // 避免 { password / aws_secret_access_key / dd_api_key / twilio_* / client-key-data / Authorization } 漏脱敏。
        const keySerialized = JSON.stringify(k);
        const valSerialized = JSON.stringify(fieldVal);
        const keyPrefixEnd = keySerialized.length + 1;
        const pairText = `${keySerialized}:${valSerialized}`;
        const pair = collectRedactionSpans(pairText, plan, {
          ...options,
          shouldRedactRule: (ruleId) =>
            (ruleId === 'secret-assignment' || ruleId === 'api-token-formats') && outerShouldRedactRule(ruleId),
        });
        const valueSpans = pair.spans.filter((span) => span.end > keyPrefixEnd);
        if (valueSpans.length > 0) {
          const merged = mergeRedactionSpans(valueSpans);
          let nextVal = null;
          const allInsideQuotes = merged.every((span) => span.start >= keyPrefixEnd + 1 && span.end <= pairText.length - 1);
          if (allInsideQuotes) {
            let rewritten = '';
            let cursor = keyPrefixEnd;
            for (const span of merged) {
              rewritten += pairText.slice(cursor, span.start) + span.replacement;
              cursor = span.end;
            }
            rewritten += pairText.slice(cursor);
            try {
              const parsed = JSON.parse(rewritten);
              if (typeof parsed === 'string') nextVal = parsed;
            } catch {
              nextVal = null;
            }
          }
          fieldVal = nextVal ?? merged[0].replacement;
          fieldCount += merged.length;
          fieldFindings.push(...pair.findings);
        }
      }
      if (fieldCount > 0) {
        changed = true;
        count += fieldCount;
        findings.push(...fieldFindings);
        next[k] = fieldVal;
      } else {
        next[k] = v;
      }
    }
    return { value: changed ? next : value, count, findings };
  }
  return { value, count: 0, findings: [] };
}

export function redactMessages(messages, plan, options = {}) {
  if (!Array.isArray(messages) || messages.length === 0 || !plan) {
    return { messages: Array.isArray(messages) ? messages : [], redactedCount: 0, findings: [] };
  }
  const settings = plan.settings ?? DEFAULT_SETTINGS;
  const _slotAllocator = createSlotAllocator();
  let anyChanged = false;
  let redactedCount = 0;
  const allFindings = [];

  const out = messages.map((message, messageIndex) => {
    if (!isPlainObject(message) || !shouldScanRole(message.role, settings)) return message;
    const messageId = messageIdOf(message, messageIndex);
    const baseOpts = { ...options, _slotAllocator, role: message.role, messageId, messageIndex };

    if (typeof message.content === 'string') {
      const r = redactText(message.content, plan, { ...baseOpts, blockIndex: 0 });
      if (r.count === 0) return message;
      anyChanged = true;
      redactedCount += r.count;
      allFindings.push(...r.findings);
      return { ...message, content: r.text };
    }
    if (!Array.isArray(message.content)) return message;

    let msgChanged = false;
    const nextContent = message.content.map((block, blockIndex) => {
      if (!isPlainObject(block)) return block;
      const blockOpts = { ...baseOpts, blockIndex };
      if (block.type === 'text' && typeof block.text === 'string') {
        const r = redactText(block.text, plan, blockOpts);
        if (r.count === 0) return block;
        msgChanged = true;
        redactedCount += r.count;
        allFindings.push(...r.findings);
        return { ...block, text: r.text };
      }
      if (block.type === 'reasoning' && settings.scanReasoning && typeof block.text === 'string') {
        const r = redactText(block.text, plan, blockOpts);
        if (r.count === 0) return block;
        msgChanged = true;
        redactedCount += r.count;
        allFindings.push(...r.findings);
        return { ...block, text: r.text };
      }
      if (block.type === 'tool-call' && settings.scanToolCallArguments && block.arguments !== undefined) {
        if (typeof block.arguments === 'string') {
          const r = redactText(block.arguments, plan, blockOpts);
          if (r.count === 0) return block;
          msgChanged = true;
          redactedCount += r.count;
          allFindings.push(...r.findings);
          return { ...block, arguments: r.text };
        }
        const r = redactJsonValue(block.arguments, plan, blockOpts);
        if (r.count === 0) return block;
        msgChanged = true;
        redactedCount += r.count;
        allFindings.push(...r.findings);
        return { ...block, arguments: r.value };
      }
      return block;
    });

    if (!msgChanged) return message;
    anyChanged = true;
    return { ...message, content: nextContent };
  });

  return { messages: anyChanged ? out : messages, redactedCount, findings: allFindings };
}
