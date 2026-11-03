import { createHash } from 'node:crypto';
import {
  ALLOWED_SCAN_ROLES,
  AUXILIARY_PURPOSES,
  COMMAND_WRAPPER_TOKENS,
  CONFIDENCE_LABELS,
  COPY_COMMAND_TOKENS,
  DEFAULT_SETTINGS,
  ENTROPY_THRESHOLDS,
  EXCERPT_LIMITS,
  FILE_NAME_RULE_ORDER,
  FILE_RULE_ORDER,
  KEY_PATH_EXCLUDED_BASENAMES,
  KEY_PATH_EXCLUDED_SUFFIXES,
  KEY_PATH_EXTENSIONS,
  LIKELY_KEY_FILE_NAME_GLOBS,
  MATCHED_CLOSE,
  MATCHED_OPEN,
  MIN_SECRET_VALUE_LENGTH,
  MIN_URI_PASSWORD_LENGTH,
  OPENSSL_KEY_SUBCOMMANDS,
  PATTERN_SOURCE,
  PEM_BODY_SCAN_LIMIT,
  PEM_BODY_WINDOW,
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
  TEXT_RULE_ORDER,
  WRAPPER_FLAGS_WITH_VALUE,
} from './rules.js';

const REGEX = {
  pemHeader: new RegExp(PATTERN_SOURCE.pemPrivateKeyHeader, 'g'),
  secretAssignment: new RegExp(PATTERN_SOURCE.secretAssignment, 'gi'),
  apiToken: new RegExp(PATTERN_SOURCE.apiToken, 'g'),
  uriEmbeddedCredentials: new RegExp(PATTERN_SOURCE.uriEmbeddedCredentials, 'gi'),
};

const TEXT_SCAN_LIMIT = 2 * 1024 * 1024;

const REFERENCE_VALUE_REGEXPS = REFERENCE_VALUE_PATTERN_SOURCE.map((source) => new RegExp(source));

const SETS = {
  readCommands: new Set(READ_COMMAND_TOKENS),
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

function firstStringGroup(groups) {
  for (const group of Array.isArray(groups) ? groups : []) {
    if (typeof group === 'string' && group.length > 0) return group;
  }
  return '';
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
  for (const hint of PLACEHOLDER_HINTS) {
    if (lower.includes(hint)) return true;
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

function isBase64Char(char) {
  if (char === undefined) return false;
  const code = char.charCodeAt(0);
  if (code >= 65 && code <= 90) return true;
  if (code >= 97 && code <= 122) return true;
  if (code >= 48 && code <= 57) return true;
  return char === '+' || char === '/' || char === '=';
}

function matchPrivateKeyPem(text) {
  const matches = [];
  for (const header of execAll(REGEX.pemHeader, text)) {
    const headerText = header.matchText;
    const type = headerText.slice('-----BEGIN '.length, headerText.length - '-----'.length);
    const endMarker = `-----END ${type}-----`;
    const bodyStart = header.index + headerText.length;

    const runLimit = Math.min(text.length, bodyStart + PEM_BODY_SCAN_LIMIT);
    let cursor = bodyStart;
    let runEnd = bodyStart;
    while (cursor < runLimit) {
      const char = text[cursor];
      if (char === '\n' || char === '\r' || char === ' ' || char === '\t' || isBase64Char(char)) {
        cursor += 1;
        runEnd = cursor;
        continue;
      }
      break;
    }

    const windowEnd = Math.min(runEnd, bodyStart + PEM_BODY_WINDOW);
    let base64Count = 0;
    for (let i = bodyStart; i < windowEnd; i += 1) {
      if (isBase64Char(text[i])) base64Count += 1;
    }
    if (base64Count < PEM_MIN_BASE64) continue;

    const endIndex = text.indexOf(endMarker, runEnd);
    if (endIndex < 0) continue;

    const matchText = text.slice(header.index, endIndex + endMarker.length);
    matches.push({
      index: header.index,

      matchText,
      highlightStart: 0,
      highlightEnd: matchText.length,
      previewText: headerText,
    });
  }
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

function scanCommandSegments(text, commandSet) {
  const matches = [];
  for (const segment of splitCommandSegments(text)) {
    const trimmed = trimSegment(segment.text);
    if (trimmed.text.length === 0) continue;
    const lowerSegment = segment.text.toLowerCase();
    if (lowerSegment.includes('-pubout') || lowerSegment.includes('-pubkey')) continue;

    const tokens = tokenizeSegment(segment.text);
    if (tokens.length === 0) continue;
    const commandIndex = findCommandIndex(tokens);
    if (commandIndex >= tokens.length) continue;

    const command = tokens[commandIndex].value.toLowerCase();
    if (!commandSet.has(command)) continue;
    if (command === 'openssl') {
      const subcommand = tokens[commandIndex + 1];
      if (!subcommand || !SETS.opensslKeySubcommands.has(subcommand.value.toLowerCase())) continue;
    }

    const keyToken = findKeyPathToken(tokens, commandIndex + 1);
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
  return scanCommandSegments(text, SETS.readCommands);
}

function matchKeyMaterialCopy(text) {
  return scanCommandSegments(text, SETS.copyCommands);
}

function matchSecretAssignment(text) {
  const matches = [];
  for (const raw of execAll(REGEX.secretAssignment, text)) {
    const value = firstStringGroup(raw.groups);
    if (!value || value.length < MIN_SECRET_VALUE_LENGTH) continue;
    if (isPlaceholderValue(value, MIN_SECRET_VALUE_LENGTH)) continue;
    if (isReferenceValue(value)) continue;
    const threshold =
      value.length < ENTROPY_THRESHOLDS.assignmentShortLength
        ? ENTROPY_THRESHOLDS.assignmentShort
        : ENTROPY_THRESHOLDS.assignment;
    if (shannonEntropy(value) < threshold) continue;

    const matchText = raw.matchText;
    let highlightStart = matchText.lastIndexOf(value);
    if (highlightStart < 0) highlightStart = 0;
    matches.push({
      index: raw.index,
      matchText,
      highlightStart,
      highlightEnd: highlightStart + value.length,
      previewText: value,
    });
  }
  return matches;
}

function matchApiTokenFormats(text) {
  const matches = [];
  for (const raw of execAll(REGEX.apiToken, text)) {
    const token = raw.matchText;
    if (isPlaceholderValue(token, 1)) continue;
    if (shannonEntropy(token) < ENTROPY_THRESHOLDS.token) continue;
    matches.push({
      index: raw.index,
      matchText: token,
      highlightStart: 0,
      highlightEnd: token.length,
      previewText: token,
    });
  }
  return matches;
}

function matchUriEmbeddedCredentials(text) {
  const matches = [];
  for (const raw of execAll(REGEX.uriEmbeddedCredentials, text)) {
    const password = firstStringGroup(raw.groups);
    if (!password || password.length < MIN_URI_PASSWORD_LENGTH) continue;
    if (isPlaceholderValue(password, MIN_URI_PASSWORD_LENGTH)) continue;
    if (isReferenceValue(password)) continue;
    const matchText = raw.matchText;
    let highlightStart = matchText.lastIndexOf(password);
    if (highlightStart < 0) highlightStart = 0;
    matches.push({
      index: raw.index,
      matchText,
      highlightStart,
      highlightEnd: highlightStart + password.length,
      previewText: password,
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
        });
      }
    }
    matches.sort((left, right) => left.index - right.index);
    return matches;
  };
}

function compileUserRegex(source, where, flags) {
  if (source instanceof RegExp) return new RegExp(source.source, source.flags);
  if (typeof source !== 'string') {
    throw new TypeError(
      `dsh-content-guard: invalid regex in ${where}: expected string, got ${source === null ? 'null' : typeof source}`,
    );
  }
  try {
    return new RegExp(source, flags);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`dsh-content-guard: invalid regex in ${where} ${JSON.stringify(source)}: ${detail}`);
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
    if (action !== 'ask' && action !== 'off') continue;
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

  enumOf('mode', ['ask', 'block'], 'mode must be "ask" or "block"');
  enumOf('remember', ['session', 'turn', 'never'], 'remember must be "session", "turn" or "never"');
  enumOf('sensitivity', SENSITIVITY_LEVELS, `sensitivity must be "strict", "standard" or "relaxed"`);
  enumOf('showMatchedContent', ['popup', 'both', 'none'], 'showMatchedContent must be "popup", "both" or "none"');
  enumOf('locale', ['zh', 'en'], 'locale must be "zh" or "en"');

  intInRange('timeoutMs', 5000, 600000);
  intInRange('excerptChars', EXCERPT_LIMITS.excerptChars.min, EXCERPT_LIMITS.excerptChars.max);
  intInRange('maxHighlightChars', EXCERPT_LIMITS.maxHighlightChars.min, EXCERPT_LIMITS.maxHighlightChars.max);
  intInRange('maxPromptFindings', EXCERPT_LIMITS.maxPromptFindings.min, EXCERPT_LIMITS.maxPromptFindings.max);
  if (cfg.maxFileScanBytes !== undefined && cfg.maxFileScanBytes !== null) {
    if (!Number.isInteger(cfg.maxFileScanBytes) || cfg.maxFileScanBytes < 1024) {
      throw new Error('content-guard: maxFileScanBytes must be an integer >= 1024');
    }
  }

  if (cfg.scanRoles !== undefined && cfg.scanRoles !== null) {
    for (const role of [...cfg.scanRoles]) {
      if (!ALLOWED_SCAN_ROLES.includes(role)) {
        throw new Error(`content-guard: scanRoles contains unsupported role ${JSON.stringify(role)}`);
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
      throw new Error('content-guard: ruleOverrides must be an object mapping ruleId to "ask" or "off"');
    }
    for (const [ruleId, action] of Object.entries(overrides)) {
      if (action !== 'ask' && action !== 'off') {
        throw new Error(`content-guard: ruleOverrides["${ruleId}"] must be "ask" or "off", got ${JSON.stringify(action)}`);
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

  const timeoutMs = clampInt(cfg.timeoutMs, 5000, 600000, defaults.timeoutMs);

  return {
    enabled: boolSetting(cfg, 'enabled'),
    mode: cfg.mode === 'block' || cfg.mode === 'ask' ? cfg.mode : defaults.mode,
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
  if (override === 'ask') return true;
  if (isRuleDisabled(settings.disabledRules, ruleId, meta.category)) return false;
  const allowedConfidences = SENSITIVITY_PRESETS[settings.sensitivity] ?? SENSITIVITY_PRESETS.standard;
  return allowedConfidences.includes(meta.confidence);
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

  return { textRules, fileRules, fileNameRules, settings };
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
  if (typeof fileName === 'string' && fileName.length > 0) finding.fileName = fileName;
  return finding;
}

function findingKey(ruleId, kind, messageId, blockIndex) {
  return `${ruleId}\u0000${kind}\u0000${messageId}\u0000${blockIndex}`;
}

function findFirstMatch(plan, rule, text) {
  const matches = rule.match(text);
  if (!Array.isArray(matches)) return null;
  for (const match of matches) {
    if (!match || typeof match !== 'object') continue;
    const matchText = typeof match.matchText === 'string' ? match.matchText : '';
    if (matchText.length === 0) continue;
    if (isExempt(plan, matchText)) continue;
    return match;
  }
  return null;
}

function scanTextRules(findings, seen, plan, text, kind, role, messageId, messageIndex, blockIndex) {
  if (typeof text !== 'string' || text.length === 0) return;
  const settings = plan.settings ?? {};
  const subject = text.length > TEXT_SCAN_LIMIT ? text.slice(0, TEXT_SCAN_LIMIT) : text;
  for (const rule of plan.textRules ?? []) {
    const key = findingKey(rule.id, kind, messageId, blockIndex);
    if (seen.has(key)) continue;
    const match = findFirstMatch(plan, rule, subject);
    if (!match) continue;
    seen.add(key);
    findings.push(makeFinding(rule, kind, role, messageId, messageIndex, blockIndex, subject, match, undefined, settings));
  }
}

function scanFileRules(findings, seen, plan, text, refInfo) {
  if (typeof text !== 'string' || text.length === 0) return;
  const settings = plan.settings ?? {};
  for (const rule of plan.fileRules ?? []) {
    const key = findingKey(rule.id, 'file-content', refInfo.messageId, refInfo.blockIndex);
    if (seen.has(key)) continue;
    const match = findFirstMatch(plan, rule, text);
    if (!match) continue;
    seen.add(key);
    findings.push(
      makeFinding(
        rule,
        'file-content',
        refInfo.role,
        refInfo.messageId,
        refInfo.messageIndex,
        refInfo.blockIndex,
        text,
        match,
        refInfo.fileName,
        settings,
      ),
    );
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
  void options;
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
    scanTextRules(findings, seen, plan, content, 'text', role, messageId, index, 0);
    return findings;
  }
  if (!Array.isArray(content)) return findings;

  for (let blockIndex = 0; blockIndex < content.length; blockIndex += 1) {
    const block = content[blockIndex];
    if (!isPlainObject(block)) continue;
    switch (block.type) {
      case 'text':
        scanTextRules(findings, seen, plan, block.text, 'text', role, messageId, index, blockIndex);
        break;
      case 'reasoning':
        if (settings.scanReasoning) {
          scanTextRules(findings, seen, plan, block.text, 'text', role, messageId, index, blockIndex);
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

export function scanFileText(text, plan, refInfo = {}) {
  const findings = [];
  if (typeof text !== 'string' || text.length === 0 || !plan) return findings;
  const settings = plan.settings ?? DEFAULT_SETTINGS;
  if (!settings.scanFileContents) return findings;
  if ((plan.fileRules ?? []).length === 0) return findings;

  const maxFileScanBytes = Number.isFinite(settings.maxFileScanBytes)
    ? settings.maxFileScanBytes
    : DEFAULT_SETTINGS.maxFileScanBytes;
  const scanText = text.length > maxFileScanBytes ? text.slice(0, maxFileScanBytes) : text;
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
    rows.push([
      typeof finding.ruleId === 'string' ? finding.ruleId : '',
      typeof where.kind === 'string' ? where.kind : '',
      typeof where.messageId === 'string' ? where.messageId : '',
      Number.isInteger(where.blockIndex) ? where.blockIndex : 0,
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
    const key = `${ruleId}\u0000${category}\u0000${confidence}`;
    let group = groupIndex.get(key);
    if (!group) {
      group = { ruleId, category, confidence, count: 0, locations: [] };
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
  const meta = RULE_META[group.ruleId];
  const ruleLabel = meta?.label?.[lang] ?? group.ruleId;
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

function renderExcerpt(excerpt, options) {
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

  const before = matched.slice(0, highlightStart);
  const hit = matched.slice(highlightStart, highlightEnd);
  const after = matched.slice(highlightEnd);
  return `${prefix}${before}${MATCHED_OPEN}${hit}${MATCHED_CLOSE}${after}${suffix}`;
}

function renderHighlighted(findings, lang, options) {
  const lines = [REASON_HEADER[lang]];
  const shown = findings.slice(0, options.maxFindings);
  shown.forEach((finding, index) => {
    if (!isPlainObject(finding)) return;
    const meta = RULE_META[finding.ruleId];
    const ruleLabel = meta?.label?.[lang] ?? (typeof finding.ruleId === 'string' ? finding.ruleId : '');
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
