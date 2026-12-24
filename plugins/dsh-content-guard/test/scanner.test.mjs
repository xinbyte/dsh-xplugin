import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import * as scanner from '../lib/scanner.js';
import {
  compilePlan,
  scanMessageAt,
  scanMessages,
  collectFileRefs,
  scanFileText,
  buildExcerpt,
  isProbablyBinary,
  maskPreview,
  fingerprintFindings,
  formatFindings,
} from '../lib/scanner.js';
import { RULE_META, RULE_ORDER, TOKEN_DETECTORS } from '../lib/rules.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCANNER_PATH = path.join(HERE, '..', 'lib', 'scanner.js');
const RULES_PATH = path.join(HERE, '..', 'lib', 'rules.js');

const PEM_HEADER = '-----BEGIN ' + 'RSA PRIVATE KEY' + '-----';
const PEM_END = '-----END ' + 'RSA PRIVATE KEY' + '-----';

const PEM_BODY = 'MIIE' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2W3x4Y5z6'.repeat(4);

const RANDOM_B64 =
  'jCvizt7CannWwvmJDiBr0FTPt6sjVKYOhp2s3PngSKncevjpaloupPxWqO1o1WmKSukPDKLKM1FR2y6WoxfNq2FBqoypDMlZp5kSTues9rXs1AZbZVhK39Gpmn2A5IJe';

const FAKE_PASSWORD = 'S3cr3t-P@ssw0rd-2026';

const FAKE_SK_TOKEN = 'sk-' + 'AqwAHtOOl3AFZkPwKMi0Mt1k9VvTGLW9';

const FAKE_JWT = [
  'eyJhbGciOiJIUzI1NiJ9',
  'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
  'abcdefghijklmnopqrstuvwxyz012345',
].join('.');

const TOKENS = {
  sk: FAKE_SK_TOKEN,
  skLive: 'sk_live_ZF3EMmxjpxw6BgsIotHhs7Xl',
  ghp: 'ghp_kB8nE9XAQGwcjnDJwIlbKj9WzpVJpI3lTa43',
  githubPat:
    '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',
  glpat: 'glpat-gV0QBtfggys2QYl1sLi3',
  npm: 'npm_FtGFIHK71fSyuXuO2UwXgqD4RD9tg93oZxtB',
  pypi: 'pypi-AgEIcHlwaS5vcmczlWNKLmshRl-I7QsiXqxoimVguryrmAK4nCrPbjyALotVtns2V_Our83yUZd',
  hf: 'hf_z52XmnlM6WQHK1WKrZXzBh1kC6ApOlc5Wx',
  aiza: 'AIza9aaZJyUMKOCVLHO6es9Wm23ultSDMT3gAbu',
  xoxb: 'xoxb-123456789012-987654321098-K5ZL99umnSekS4Hl1rboqlIL',
  openrouter: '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',
  groq: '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',
  jwt: FAKE_JWT,
  akia: 'AKIA7PUHVFTLKX1LT16B',
  awsSecret: 'aws_secret_access_key = /a1MVHCchaa1PVb3z2HAxz3+lpUtAyCeTfGfGOD8',
};

function wrap(text, width = 64) {
  const lines = [];
  for (let index = 0; index < text.length; index += width) lines.push(text.slice(index, index + width));
  return lines.join('\n');
}

function fakePem(body = PEM_BODY) {
  return [PEM_HEADER, wrap(body), PEM_END].join('\n');
}

function textMessage(text, role = 'user', extra = {}) {
  return [{ role, content: [{ type: 'text', text }], ...extra }];
}

function fileMessage(name, role = 'user') {
  return [
    {
      role,
      content: [{ type: 'file', attachment: { attachmentId: 'att-' + name, name, bytes: 42 } }],
    },
  ];
}

function scanText(text, config, role = 'user') {
  return scanMessages(textMessage(text, role), compilePlan(config));
}

function hasRule(findings, ruleId) {
  return findings.some((finding) => finding.ruleId === ruleId);
}

function hasRuleId(rules, ruleId) {
  return rules.some((rule) => rule.id === ruleId);
}

function assertNoRawContent(texts, rawValues) {
  for (const text of texts) {
    for (const raw of rawValues) {
      assert.equal(text.includes(raw), false, `文案泄露原文: ${raw.slice(0, 8)}…`);
    }
  }
}

test('导出全部 API（含 scanMessageAt / buildExcerpt）', () => {
  for (const name of [
    'compilePlan',
    'scanMessageAt',
    'scanMessages',
    'collectFileRefs',
    'scanFileText',
    'buildExcerpt',
    'isProbablyBinary',
    'maskPreview',
    'fingerprintFindings',
    'formatFindings',
  ]) {
    assert.equal(typeof scanner[name], 'function', `缺少导出 ${name}`);
  }
});

test('scanner.js 只 import node: 内建模块与 ./rules.js，绝不 import @deepseek-ai/*', () => {
  const source = readFileSync(SCANNER_PATH, 'utf8');
  const specs = [...source.matchAll(/import[^;]*?from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
  assert.ok(specs.length >= 2, '应至少 import node:crypto 与 ./rules.js');
  for (const spec of specs) {
    assert.ok(spec.startsWith('node:') || spec === './rules.js', `scanner.js 出现了非内建依赖: ${spec}`);
  }
  assert.ok(specs.includes('node:crypto'));
  assert.equal(/require\s*\(/.test(source), false);
  assert.equal(specs.some((spec) => spec.startsWith('@deepseek-ai')), false);
});

test('rules.js 是纯数据：无 import / require / function 定义', () => {
  const source = readFileSync(RULES_PATH, 'utf8');
  assert.equal(/^\s*import\s/m.test(source), false);
  assert.equal(/require\s*\(/.test(source), false);
  assert.equal(/\bfunction\b/.test(source), false);
});

test('RULE_META 覆盖全部规则并带 category/confidence/scopes/contentRequired', () => {
  const expectedConfidence = {
    'private-key-pem': 'high',
    'file-content-private-key': 'high',
    'api-token-formats': 'high',
    'sensitive-file-name': 'high',
    'key-material-read': 'medium',
    'secret-assignment': 'medium',
    'uri-embedded-credentials': 'medium',
    'file-content-secret': 'medium',
    'likely-key-file-name': 'medium',
    'key-material-copy': 'low',
    'fixed-string': 'high',
    'custom-pattern': 'high',
  };
  assert.deepEqual(RULE_ORDER.slice().sort(), Object.keys(expectedConfidence).sort());
  for (const [ruleId, confidence] of Object.entries(expectedConfidence)) {
    const meta = RULE_META[ruleId];
    assert.ok(meta, `缺少 RULE_META.${ruleId}`);
    assert.equal(meta.confidence, confidence, `${ruleId} confidence`);
    assert.ok(['private-key', 'secret', 'filename', 'custom'].includes(meta.category), `${ruleId} category`);
    assert.ok(Array.isArray(meta.scopes) && meta.scopes.length > 0, `${ruleId} scopes`);
    for (const scope of meta.scopes) assert.ok(['text', 'file-content', 'file-name'].includes(scope));
    assert.equal(typeof meta.contentRequired, 'boolean');
    assert.equal(typeof meta.label.zh, 'string');
    assert.equal(typeof meta.label.en, 'string');
  }
  assert.equal(RULE_META['likely-key-file-name'].contentRequired, true);
  assert.equal(RULE_META['sensitive-file-name'].contentRequired, false);
  assert.deepEqual(RULE_META['api-token-formats'].scopes, ['text', 'file-content']);
});

test('compilePlan() 默认（standard）规则集合与 settings 默认值', () => {
  const plan = compilePlan();
  assert.deepEqual(plan.textRules.map((rule) => rule.id), [
    'private-key-pem',
    'key-material-read',
    'secret-assignment',
    'api-token-formats',
    'uri-embedded-credentials',
  ]);
  assert.deepEqual(plan.fileRules.map((rule) => rule.id), [
    'file-content-private-key',
    'api-token-formats',
    'uri-embedded-credentials',
    'file-content-secret',
  ]);
  assert.deepEqual(plan.fileNameRules.map((rule) => rule.id), ['sensitive-file-name', 'likely-key-file-name']);

  for (const rule of plan.textRules) {
    assert.equal(typeof rule.match, 'function');
    assert.equal(typeof rule.category, 'string');
    assert.ok(['high', 'medium', 'low'].includes(rule.confidence));
    assert.equal(rule.requiresContentMatch, false);
  }
  for (const rule of plan.fileRules) assert.equal(typeof rule.match, 'function');
  for (const rule of plan.fileNameRules) {
    assert.equal(typeof rule.test, 'function');
    assert.equal(typeof rule.contentRequired, 'boolean');
  }

  const { settings } = plan;
  assert.equal(settings.enabled, true);
  assert.equal(settings.mode, 'ask');
  assert.equal(settings.timeoutMs, 0);
  assert.equal(settings.remember, 'session');
  assert.equal(settings.sensitivity, 'standard');
  assert.deepEqual(settings.ruleOverrides, {});
  assert.equal(settings.showMatchedContent, 'popup');
  assert.equal(settings.excerptChars, 120);
  assert.equal(settings.maxHighlightChars, 200);
  assert.equal(settings.maxPromptFindings, 5);
  assert.deepEqual(settings.scanRoles, ['user', 'tool', 'assistant']);
  assert.equal(settings.scanSystem, false);
  assert.equal(settings.scanReasoning, false);
  assert.equal(settings.scanToolCallArguments, false);
  assert.equal(settings.scanFileContents, true);
  assert.equal(settings.maxFileScanBytes, 65536);
  assert.equal(settings.skipAuxiliaryCalls, false);
  assert.equal(settings.failClosedOnError, true);
  assert.equal(settings.locale, 'zh');
  assert.deepEqual(settings.disabledRules, []);
  assert.deepEqual(settings.disabledDetectors, []);
  assert.deepEqual(settings.allowedStrings, []);
});

test('灵敏度矩阵：strict 含 low，standard 含 high+medium，relaxed 仅 high', () => {
  const strict = compilePlan({ sensitivity: 'strict' });
  assert.deepEqual(strict.textRules.map((rule) => rule.id), [
    'private-key-pem',
    'key-material-read',
    'secret-assignment',
    'api-token-formats',
    'uri-embedded-credentials',
    'key-material-copy',
  ]);
  assert.equal(strict.fileRules.length, 4);
  assert.deepEqual(strict.fileNameRules.map((rule) => rule.id), ['sensitive-file-name', 'likely-key-file-name']);

  const standard = compilePlan({ sensitivity: 'standard' });
  assert.equal(hasRuleId(standard.textRules, 'key-material-copy'), false);
  assert.equal(hasRuleId(standard.textRules, 'key-material-read'), true);
  assert.equal(hasRuleId(standard.fileRules, 'file-content-secret'), true);
  assert.equal(hasRuleId(standard.fileNameRules, 'likely-key-file-name'), true);

  const relaxed = compilePlan({ sensitivity: 'relaxed' });
  assert.deepEqual(relaxed.textRules.map((rule) => rule.id), ['private-key-pem', 'api-token-formats']);
  assert.deepEqual(relaxed.fileRules.map((rule) => rule.id), ['file-content-private-key', 'api-token-formats']);
  assert.deepEqual(relaxed.fileNameRules.map((rule) => rule.id), ['sensitive-file-name']);
});

test('relaxed 下 medium/low 规则不生效：key-material-read 命中被放行', () => {
  assert.deepEqual(scanText('cat ~/.ssh/id_rsa', { sensitivity: 'relaxed' }), []);
  assert.equal(hasRule(scanText('cat ~/.ssh/id_rsa', { sensitivity: 'standard' }), 'key-material-read'), true);
  assert.deepEqual(scanText('password = ' + FAKE_PASSWORD, { sensitivity: 'relaxed' }), []);
  assert.equal(hasRule(scanText('password = ' + FAKE_PASSWORD, { sensitivity: 'standard' }), 'secret-assignment'), true);
});

test('ruleOverrides: off 关闭规则，ask 可在 relaxed 下单独开启 medium/low 规则', () => {
  const off = compilePlan({ ruleOverrides: { 'private-key-pem': 'off' } });
  assert.equal(hasRuleId(off.textRules, 'private-key-pem'), false);
  assert.equal(hasRuleId(off.fileRules, 'file-content-private-key'), true);

  const ask = compilePlan({ sensitivity: 'relaxed', ruleOverrides: { 'key-material-read': 'ask', 'key-material-copy': 'ask' } });
  assert.deepEqual(ask.textRules.map((rule) => rule.id), [
    'private-key-pem',
    'key-material-read',
    'api-token-formats',
    'key-material-copy',
  ]);
  assert.equal(hasRule(scanText('cat ~/.ssh/id_rsa', { sensitivity: 'relaxed', ruleOverrides: { 'key-material-read': 'ask' } }), 'key-material-read'), true);
});

test('优先级：ruleOverrides > disabledRules > sensitivity 预设', () => {
  const askWins = compilePlan({ disabledRules: ['private-key-pem'], ruleOverrides: { 'private-key-pem': 'ask' } });
  assert.equal(hasRuleId(askWins.textRules, 'private-key-pem'), true);

  const offWins = compilePlan({ ruleOverrides: { 'api-token-formats': 'off' } });
  assert.equal(hasRuleId(offWins.textRules, 'api-token-formats'), false);

  const disabled = compilePlan({ sensitivity: 'strict', disabledRules: ['key-material-copy'] });
  assert.equal(hasRuleId(disabled.textRules, 'key-material-copy'), false);
});

test('disabledRules 支持按 ruleId 与 category 关闭', () => {
  const byId = compilePlan({ disabledRules: ['private-key-pem'] });
  assert.equal(hasRuleId(byId.textRules, 'private-key-pem'), false);
  assert.equal(hasRuleId(byId.fileRules, 'file-content-private-key'), true);

  const byCategory = compilePlan({ disabledRules: ['private-key'] });
  for (const rule of byCategory.textRules) assert.notEqual(rule.category, 'private-key');
  for (const rule of byCategory.fileRules) assert.notEqual(rule.category, 'private-key');

  assert.equal(compilePlan({ disabledRules: ['filename'] }).fileNameRules.length, 0);
  assert.equal(hasRuleId(compilePlan({ blockedStrings: ['M'], disabledRules: ['custom'] }).textRules, 'fixed-string'), false);
});

test('自定义规则（fixed-string / custom-pattern）各档灵敏度都启用，可被 override 关闭', () => {
  for (const sensitivity of ['strict', 'standard', 'relaxed']) {
    const plan = compilePlan({ sensitivity, blockedStrings: ['MY_FAKE_MARKER_123'], blockedPatterns: ['ABC[0-9]+'] });
    assert.equal(hasRuleId(plan.textRules, 'fixed-string'), true, `${sensitivity} fixed-string`);
    assert.equal(hasRuleId(plan.textRules, 'custom-pattern'), true, `${sensitivity} custom-pattern`);
    assert.equal(hasRuleId(plan.fileRules, 'fixed-string'), true, `${sensitivity} file fixed-string`);
  }
  const off = compilePlan({ blockedStrings: ['MY_FAKE_MARKER_123'], ruleOverrides: { 'fixed-string': 'off' } });
  assert.equal(hasRuleId(off.textRules, 'fixed-string'), false);
  const offByCategory = compilePlan({ blockedPatterns: ['ABC'], disabledRules: ['custom'] });
  assert.equal(hasRuleId(offByCategory.textRules, 'custom-pattern'), false);
});

test('compilePlan 对非法 blockedPatterns / allowedPatterns 抛清晰错误（含 pattern）', () => {
  assert.throws(
    () => compilePlan({ blockedPatterns: ['(', 'ok[0-9]'] }),
    (error) =>
      error instanceof Error &&
      /blockedPatterns\[0\]/.test(error.message) &&
      /invalid regex/i.test(error.message),
  );
  assert.throws(
    () => compilePlan({ allowedPatterns: ['[a-'] }),
    (error) =>
      error instanceof Error && /allowedPatterns\[0\]/.test(error.message) && /invalid regex/i.test(error.message),
  );
  assert.throws(
    () => compilePlan({ blockedPatterns: [42] }),
    (error) => error instanceof Error && /blockedPatterns\[0\]/.test(error.message),
  );
});

test('compilePlan 接受 partial / null / undefined 配置并回退默认值', () => {
  for (const config of [undefined, null, {}, { scanSystem: true }]) {
    const plan = compilePlan(config);
    assert.equal(plan.textRules.length, 5);
    assert.equal(plan.fileRules.length, 4);
    assert.equal(plan.fileNameRules.length, 2);
  }
  const plan = compilePlan({ scanSystem: true, scanRoles: ['user', 'developer', 'bogus'], maxFileScanBytes: 10 });
  assert.equal(plan.settings.scanSystem, true);
  assert.deepEqual(plan.settings.scanRoles, ['user', 'developer']);
  assert.equal(plan.settings.maxFileScanBytes, 10);
});

test('compilePlan 归一化新配置项：范围夹取 / 非法值回退', () => {
  const low = compilePlan({ sensitivity: 'bogus', excerptChars: 1, maxHighlightChars: 10, maxPromptFindings: 99, timeoutMs: 10 });
  assert.equal(low.settings.sensitivity, 'standard');
  assert.equal(low.settings.excerptChars, 32);
  assert.equal(low.settings.maxHighlightChars, 40);
  assert.equal(low.settings.maxPromptFindings, 20);
  assert.equal(low.settings.timeoutMs, 5000);
  assert.equal(compilePlan({ timeoutMs: 0 }).settings.timeoutMs, 0);
  assert.equal(compilePlan({ timeoutMs: -5 }).settings.timeoutMs, 0);

  const high = compilePlan({ excerptChars: 5000, maxHighlightChars: 9000, maxPromptFindings: 0, timeoutMs: 10 ** 9, showMatchedContent: 'nope' });
  assert.equal(high.settings.excerptChars, 1000);
  assert.equal(high.settings.maxHighlightChars, 2000);
  assert.equal(high.settings.maxPromptFindings, 1);
  assert.equal(high.settings.timeoutMs, 600000);
  assert.equal(high.settings.showMatchedContent, 'popup');

  const overrides = compilePlan({ ruleOverrides: { ok: 'ask', bad: 'nope', '': 'off' } });
  assert.deepEqual(overrides.settings.ruleOverrides, { ok: 'ask' });
});

test('extraFileNames / disableDefaultFileNames 生效（extra 视为 high）', () => {
  const extra = compilePlan({ extraFileNames: ['secret-doc.*'] });
  assert.equal(hasRule(scanMessages(fileMessage('secret-doc.bin'), extra), 'sensitive-file-name'), true);
  assert.equal(hasRule(scanMessages(fileMessage('id_rsa'), extra), 'sensitive-file-name'), true);

  const onlyExtra = compilePlan({ disableDefaultFileNames: true, extraFileNames: ['secret-doc.*'] });
  assert.equal(hasRule(scanMessages(fileMessage('secret-doc.bin'), onlyExtra), 'sensitive-file-name'), true);
  assert.equal(hasRule(scanMessages(fileMessage('id_rsa'), onlyExtra), 'sensitive-file-name'), false);

  const disabledDefaults = compilePlan({ disableDefaultFileNames: true });
  assert.equal(disabledDefaults.fileNameRules.length, 0);
});

test('private-key-pem：≥128 字符 base64 正文 + 匹配 END 标记才命中', () => {
  const plan = compilePlan();
  const hit = scanMessages(textMessage(fakePem()), plan);
  assert.equal(hit.length, 1);
  assert.equal(hit[0].ruleId, 'private-key-pem');
  assert.equal(hit[0].category, 'private-key');
  assert.equal(hit[0].confidence, 'high');
  assert.equal(hit[0].requiresContentMatch, false);
  assert.deepEqual(hit[0].where, {
    kind: 'text',
    role: 'user',
    messageId: 'req:0',
    blockIndex: 0,
    messageIndex: 0,
  });
  assert.ok(hit[0].preview.length <= 24);
  assert.equal(hit[0].preview.includes(PEM_BODY), false);
  assert.ok(hit[0].excerpt.matched.startsWith(PEM_HEADER));
  assert.equal(hit[0].excerpt.truncated, true);
  assert.equal(hit[0].excerpt.matched.length, 200);
  assert.equal(hit[0].excerpt.matched.includes('…'), true);
});

test('private-key-pem：128 字符正文边界（127 不命中 / 128 命中 / 跨空白计数）', () => {
  const plan = compilePlan();
  const header = [PEM_HEADER];
  const exact = RANDOM_B64.slice(0, 128);
  const short = RANDOM_B64.slice(0, 127);
  assert.equal(scanMessages(textMessage([header[0], short, PEM_END].join('\n')), plan).length, 0);
  assert.equal(scanMessages(textMessage([header[0], exact, PEM_END].join('\n')), plan).length, 1);

  const spaced = exact.replace(/(.{8})/g, '$1 ').trim();
  assert.equal(scanMessages(textMessage([header[0], spaced, PEM_END].join('\n')), plan).length, 1);
});

test('private-key-pem：纯 marker / 无 END / 截断示例 / 文档提及都不命中', () => {
  const plan = compilePlan();
  assert.deepEqual(scanMessages(textMessage(PEM_HEADER + '\n' + PEM_END), plan), []);
  assert.deepEqual(scanMessages(textMessage('文档里说 ' + PEM_HEADER + ' 表示私钥'), plan), []);
  assert.deepEqual(scanMessages(textMessage('示例：\n' + PEM_HEADER + '\nMIIE...（截断）'), plan), []);

  assert.deepEqual(scanMessages(textMessage([PEM_HEADER, wrap(PEM_BODY)].join('\n')), plan), []);
});

test('private-key-pem：正文距 marker 超过 200 字符窗口不命中', () => {
  const plan = compilePlan();
  const far = [PEM_HEADER, '-'.repeat(220), PEM_BODY, PEM_END].join('\n');
  assert.deepEqual(scanMessages(textMessage(far), plan), []);
});

test('file-content-private-key：附件内容里的 PEM 命中并带行号', () => {
  const plan = compilePlan();
  const [ref] = collectFileRefs(fileMessage('dump.txt'), plan);
  const findings = scanFileText('note line\n' + fakePem(), plan, ref);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'file-content-private-key');
  assert.equal(findings[0].where.kind, 'file-content');
  assert.equal(findings[0].fileName, 'dump.txt');
  assert.equal(findings[0].excerpt.line, 2);
  assert.equal(findings[0].preview.includes(PEM_BODY), false);
});

test('PEM：同一段文本多个私钥只产出一条 finding（按规则+位置去重）', () => {
  const plan = compilePlan();
  const twice = [fakePem(), fakePem('MIIF' + 'B'.repeat(240))].join('\n');
  assert.equal(scanMessages(textMessage(twice), plan).length, 1);
});

test('key-material-read：读取/打印私钥的命令命中', () => {
  const hits = [
    'cat ~/.ssh/id_rsa',
    'head -c 200 id_ed25519',
    'tail -n 5 /home/deploy/.ssh/id_ed25519',
    'tac ~/.ssh/id_rsa',
    'less ~/.ssh/id_rsa',
    'more id_rsa',
    'most ~/.ssh/id_rsa',
    'strings ~/.ssh/id_rsa | grep PRIVATE',
    'xxd ~/.ssh/id_rsa',
    'od -An -c ~/.ssh/id_ed25519',
    'hexdump -C ~/.ssh/id_rsa',
    'base64 ~/.ssh/id_ecdsa',
    'openssl pkey -in key.pem',
    'openssl rsa -in ~/.ssh/id_rsa -noout',
    'openssl pkcs12 -in bundle.p12 -nodes',
    'cat server.pem',
    'cat ~/.ssh/*',
    'cd /tmp && cat ~/.ssh/id_rsa',
    'ls\ncat ~/.ssh/id_rsa',
  ];
  for (const text of hits) {
    assert.equal(hasRule(scanText(text, {}, 'tool'), 'key-material-read'), true, text);
  }
});

test('key-material-read：sudo/env/command 前缀被跳过，命令段内才命中', () => {
  const plan = compilePlan();
  for (const text of [
    'sudo cat /root/.ssh/id_rsa',
    'sudo -u deploy cat /home/deploy/.ssh/id_rsa',
    'env FOO=bar cat ~/.ssh/id_rsa',
    'command cat ~/.ssh/id_dsa',
    'env -i cat ~/.ssh/id_ed25519',
  ]) {
    assert.equal(hasRule(scanMessages(textMessage(text, 'tool'), plan), 'key-material-read'), true, text);
  }

  assert.equal(hasRule(scanMessages(textMessage('cat README.md\nls id_rsa', 'tool'), plan), 'key-material-read'), false);
  assert.equal(hasRule(scanMessages(textMessage('cat README.md && ls id_rsa', 'tool'), plan), 'key-material-read'), false);
});

test('key-material-read：grep/jq/read/vim/echo 等非读取类命令不命中', () => {
  const plan = compilePlan();
  for (const text of [
    'cat README.md | grep id_rsa',
    'grep -r id_rsa ~/.ssh',
    'jq . id_rsa',
    'read id_rsa',
    'vim ~/.ssh/id_rsa',
    'echo id_rsa',
    'ls -la ~/.ssh',
  ]) {
    assert.deepEqual(scanMessages(textMessage(text, 'tool'), plan), [], text);
  }
});

test('key-material-read：公钥/证书/连接信息/普通 SSH 操作不命中', () => {
  const plan = compilePlan();
  const safe = [
    "ssh srv-a 'ls -la'",
    'ssh -F /home/user/.ssh/config srv-a "uptime"',
    'scp -F /home/user/.ssh/config app.tar srv-a:/srv/app.tar',
    'cat ~/.ssh/config',
    'cat ~/.ssh/id_rsa.pub',
    'cat ~/.ssh/known_hosts',
    'cat ~/.ssh/authorized_keys',
    'cat cert.crt',
    'cat cert.cer',
    'cp ~/.ssh/id_ed25519.pub /tmp/known-hosts-backup',
    'ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -N ""',
    'ssh-keygen -y -f ~/.ssh/id_ed25519',
    'ssh host "cat /var/log/x"',
    "ssh host 'cat /var/log/x'",
    'git clone git@github.com:org/repo.git',
  ];
  for (const text of safe) {
    assert.deepEqual(scanMessages(textMessage(text, 'tool'), plan), [], text);
  }
});

test('key-material-read：openssl x509 / -pubout / -pubkey 不命中', () => {
  const plan = compilePlan();
  for (const text of [
    'openssl x509 -in cert.pem -text -noout',
    'openssl rsa -pubout -in id_rsa',
    'openssl pkey -pubkey -in id_ed25519',
    'openssl ec -in key.pem -pubout',
  ]) {
    assert.deepEqual(scanMessages(textMessage(text, 'tool'), plan), [], text);
  }
});

test('key-material-read：finding 高亮私钥路径（excerpt.highlight 指向路径）', () => {
  const plan = compilePlan();
  const [finding] = scanMessages(textMessage('cat ~/.ssh/id_rsa', 'tool'), plan);
  const { excerpt } = finding;
  assert.equal(excerpt.matched, 'cat ~/.ssh/id_rsa');
  assert.equal(excerpt.matched.slice(excerpt.highlightStart, excerpt.highlightEnd), '~/.ssh/id_rsa');
});

test('key-material-copy：strict 下复制/打包私钥命中，standard/relaxed 默认关闭', () => {
  const strict = compilePlan({ sensitivity: 'strict' });
  for (const text of [
    'cp ~/.ssh/id_rsa /tmp/leak',
    'mv id_ed25519 /tmp',
    'tar czf keys.tgz ~/.ssh/id_rsa ~/.ssh/id_ed25519',
    'zip keys.zip id_rsa',
    'rsync -a ~/.ssh/id_rsa /tmp/',
    'scp ~/.ssh/id_rsa host:/tmp',
    'install -m600 id_rsa /tmp/x',
  ]) {
    assert.equal(hasRule(scanMessages(textMessage(text, 'tool'), strict), 'key-material-copy'), true, text);
  }
  for (const config of [{}, { sensitivity: 'relaxed' }]) {
    assert.equal(
      hasRule(scanMessages(textMessage('cp ~/.ssh/id_rsa /tmp/leak', 'tool'), compilePlan(config)), 'key-material-copy'),
      false,
    );
  }
});

test('key-material-copy：公钥复制不命中；低置信元数据正确', () => {
  const strict = compilePlan({ sensitivity: 'strict' });
  assert.deepEqual(scanMessages(textMessage('cp ~/.ssh/id_ed25519.pub /tmp/', 'tool'), strict), []);
  const [rule] = strict.textRules.filter((entry) => entry.id === 'key-material-copy');
  assert.equal(rule.confidence, 'low');
  assert.equal(rule.category, 'private-key');
});

test('secret-assignment：真实赋值命中（含 JSON / ENV / 引号形态）', () => {
  const hits = [
    'password = ' + FAKE_PASSWORD,
    'api_key: "Yq4#nB7xT2mK"',
    'export TOKEN=k9Xf2LmQ8vRt4WzN',
    '{"client_secret": "s3cr3tValue1234"}',
    'password: "Zq7#vLm2!pX9"',
  ];
  for (const text of hits) {
    assert.equal(hasRule(scanText(text), 'secret-assignment'), true, text);
  }
});

test('secret-assignment：占位符 / 短值 / 低熵不命中', () => {
  const misses = [
    'password = short',
    'password = xxxxxxxxxxxx',
    'password = <your-token>',
    'password = exampleValue123',
    'password = myplaceholder12',
    'password = REDACTED_REDACTED',
    'password = REPLACE_ME_NOW',
    'password: "abababababababab"',
    'api_key: "changeme-please-123"',
    'api_key: "abcd1234abcd1234"',
    'export TOKEN=abcdefghijklmnop',
    'password = "the quick brown fox"',
    'token = process.env[options.tokenEnv]',
    "credentials': matchUriEmbeddedCredentials",
    'PWD=/home/user/workspace',
  ];
  for (const text of misses) {
    assert.equal(hasRule(scanText(text), 'secret-assignment'), false, text);
  }
});

test('secret-assignment：env / 变量 / 函数 / 配置引用 / 全大写 ENV_NAME 不命中', () => {
  const misses = [
    'password: process.env.DB_PASSWORD',
    'token = getAccessToken()',
    'secret: "${SECRET_VALUE}"',
    'token = $DB_TOKEN',
    'token = {{vault_token}}',
    'password: "DB_PASSWORD_VALUE"',
    'token = config.apiToken',
    'token = vault.getSecret()',
    'token = os.environ["DB_TOKEN"]',
    'token = getToken()',
    'secret: "${SECRET}"',
    'api_key: "changeme"',
  ];
  for (const text of misses) {
    assert.equal(hasRule(scanText(text), 'secret-assignment'), false, text);
  }
});

test('secret-assignment：excerpt 只高亮值本身', () => {
  const plan = compilePlan();
  const [finding] = scanMessages(textMessage('password: "' + FAKE_PASSWORD + '"'), plan);
  const { excerpt } = finding;
  assert.equal(excerpt.matched.slice(excerpt.highlightStart, excerpt.highlightEnd), FAKE_PASSWORD);
  assert.ok(excerpt.highlightStart > 0);
});

test('api-token-formats：sk-/sk_live_/ghp_/github_pat_/glpat-/npm_/pypi-/hf_/AKIA/AIza/xoxb-/JWT/AWS 密钥命中', () => {
  for (const [name, token] of Object.entries(TOKENS)) {
    assert.equal(hasRule(scanText(token), 'api-token-formats'), true, name);
  }
});

test('api-token-formats：占位示例 / 低熵 / 过短 / 词内伪前缀不命中', () => {
  const misses = [
    'sk-short',
    'AKIA' + 'ABC',
    'ghi_123',
    'sk-' + 'a'.repeat(30),
    'sk-' + 'ab'.repeat(20),
    'npm_' + 'a'.repeat(36),
    'AKIA' + 'IOSFODNN7EXAMPLE',
    'AKIA' + 'ABCDEFGHIJKLMNOP',
    'task-foo-bar-baz-qux-quux',
    'https://user:password@host',
  ];
  for (const text of misses) {
    assert.equal(hasRule(scanText(text), 'api-token-formats'), false, text);
  }
});

test('api-token-formats：附件内容里的 token 由 high 规则命中', () => {
  const plan = compilePlan();
  const [ref] = collectFileRefs(fileMessage('notes.txt'), plan);
  const findings = scanFileText('here: ' + FAKE_SK_TOKEN, plan, ref);
  assert.equal(hasRule(findings, 'api-token-formats'), true);
  assert.equal(findings[0].confidence, 'high');
});

test('uri-embedded-credentials：user:password@host 命中并高亮密码', () => {
  const plan = compilePlan();
  const url = ['https://', 'deploy', ':', 'Xk9#mQ2vLp7', '@', 'db.internal:5432', '/repo'].join('');
  const findings = scanMessages(textMessage(url), plan);
  assert.equal(hasRule(findings, 'uri-embedded-credentials'), true);
  const { excerpt } = findings[0];
  assert.equal(excerpt.matched.slice(excerpt.highlightStart, excerpt.highlightEnd), 'Xk9#mQ2vLp7');
});

test('uri-embedded-credentials：无密码 / 密码过短 / 占位 / 变量引用不命中', () => {
  for (const text of [
    'https://deploy@example.com/repo',
    'https://user:short@host/x',
    'https://user:changeme123@host/x',
    'https://user:${DB_PASSWORD}@host/x',
  ]) {
    assert.equal(hasRule(scanText(text), 'uri-embedded-credentials'), false, text);
  }
});

test('sensitive-file-name：强文件名命中（含路径 basename）', () => {
  const plan = compilePlan();
  const hitNames = [
    'id_rsa',
    'id_ed25519',
    '/home/u/.ssh/id_rsa',
    'id_dsa',
    'id_ecdsa',
    'key.ppk',
    'store.p12',
    'store.pfx',
    'vault.kdbx',
    'wallet.dat',
    '.netrc',
    '.pgpass',
  ];
  for (const name of hitNames) {
    const findings = scanMessages(fileMessage(name), plan);
    assert.equal(hasRule(findings, 'sensitive-file-name'), true, name);
    const finding = findings.find((entry) => entry.ruleId === 'sensitive-file-name');
    assert.equal(finding.where.kind, 'file-name');
    assert.equal(finding.fileName, name);
    assert.equal(finding.requiresContentMatch, false);
    assert.equal(finding.confidence, 'high');
    assert.ok(finding.preview.length <= 24);
  }
});

test('sensitive-file-name：公钥 / 连接信息 / 普通文件不命中', () => {
  const plan = compilePlan();
  for (const name of [
    'notes.txt',
    'readme.md',
    'app.log',
    'config.yaml',
    'image.png',
    'id_rsa.pub',
    'id_ed25519.pub',
    'known_hosts',
    'authorized_keys',
    'config',
  ]) {
    assert.equal(hasRule(scanMessages(fileMessage(name), plan), 'sensitive-file-name'), false, name);
  }
});

test('likely-key-file-name：弱文件名命中且 requiresContentMatch=true（medium）', () => {
  const plan = compilePlan();
  for (const name of ['server.pem', 'server.key', '.env', '.env.local', 'credentials.json', 'app.keystore', 'app.jks']) {
    const findings = scanMessages(fileMessage(name), plan);
    assert.equal(hasRule(findings, 'likely-key-file-name'), true, name);
    const finding = findings.find((entry) => entry.ruleId === 'likely-key-file-name');
    assert.equal(finding.requiresContentMatch, true);
    assert.equal(finding.confidence, 'medium');
  }
});

test('文件名公共排除：*.pub/*.crt/*.cer/*.example/*.sample/*.template/*.dist/*.md', () => {
  const plan = compilePlan();
  for (const name of [
    'server.crt',
    'server.cer',
    'server.pem.md',
    '.env.example',
    'app.env.sample',
    'config.key.template',
    'release.dist',
    'id_rsa.pub',
  ]) {
    const findings = scanMessages(fileMessage(name), plan);
    assert.equal(hasRule(findings, 'likely-key-file-name'), false, name);
    assert.equal(hasRule(findings, 'sensitive-file-name'), false, name);
  }
});

test('文件名规则随灵敏度变化：relaxed 只剩 sensitive-file-name', () => {
  const relaxed = compilePlan({ sensitivity: 'relaxed' });
  assert.deepEqual(relaxed.fileNameRules.map((rule) => rule.id), ['sensitive-file-name']);
  assert.equal(hasRule(scanMessages(fileMessage('server.pem'), relaxed), 'likely-key-file-name'), false);
  assert.equal(hasRule(scanMessages(fileMessage('id_rsa'), relaxed), 'sensitive-file-name'), true);
});

test('file block 文件名规则与 scanFileContents 开关无关', () => {
  const plan = compilePlan({ scanFileContents: false });
  assert.equal(hasRule(scanMessages(fileMessage('id_rsa'), plan), 'sensitive-file-name'), true);
});

test('scanMessageAt：只扫描单条消息，位置带 messageIndex', () => {
  const plan = compilePlan();
  const messages = [
    { id: 'm-0', role: 'user', content: [{ type: 'text', text: 'clean' }] },
    { id: 'm-1', role: 'user', content: [{ type: 'text', text: 'cat ~/.ssh/id_rsa' }] },
  ];
  assert.deepEqual(scanMessageAt(messages[0], plan, 0), []);
  const findings = scanMessageAt(messages[1], plan, 1);
  assert.equal(findings.length, 1);
  assert.deepEqual(findings[0].where, {
    kind: 'text',
    role: 'user',
    messageId: 'm-1',
    blockIndex: 0,
    messageIndex: 1,
  });

  assert.equal(scanMessageAt(messages[1], plan).length, 1);
});

test('scanMessages：等价于逐条 scanMessageAt 拼接', () => {
  const plan = compilePlan();
  const messages = [
    { role: 'user', content: [{ type: 'text', text: fakePem() }] },
    { role: 'tool', content: [{ type: 'text', text: 'cat ~/.ssh/id_rsa' }] },
  ];
  const expected = messages.flatMap((message, index) => scanMessageAt(message, plan, index));
  assert.deepEqual(scanMessages(messages, plan), expected);
});

test('scanMessages：默认扫描 user/tool/assistant；system/未知角色默认不扫', () => {
  const plan = compilePlan();
  for (const role of ['user', 'tool', 'assistant']) {
    assert.equal(hasRule(scanMessages(textMessage(FAKE_SK_TOKEN, role), plan), 'api-token-formats'), true, role);
  }
  assert.deepEqual(scanMessages(textMessage(FAKE_SK_TOKEN, 'system'), plan), []);
  assert.deepEqual(scanMessages(textMessage(FAKE_SK_TOKEN, 'nonsense'), plan), []);

  const scanSystemPlan = compilePlan({ scanSystem: true });
  assert.equal(hasRule(scanMessages(textMessage(FAKE_SK_TOKEN, 'system'), scanSystemPlan), 'api-token-formats'), true);
});

test('scanMessages：developer 默认不扫，scanRoles 显式开启后才扫', () => {
  assert.deepEqual(scanMessages(textMessage(FAKE_SK_TOKEN, 'developer'), compilePlan()), []);
  const plan = compilePlan({ scanRoles: ['user', 'tool', 'assistant', 'developer'] });
  assert.equal(hasRule(scanMessages(textMessage(FAKE_SK_TOKEN, 'developer'), plan), 'api-token-formats'), true);
});

test('scanMessages：reasoning / tool-call arguments 默认不扫，开启后才扫', () => {
  const reasoningMessage = [{ role: 'assistant', content: [{ type: 'reasoning', text: FAKE_SK_TOKEN }] }];
  assert.deepEqual(scanMessages(reasoningMessage, compilePlan()), []);
  assert.equal(hasRule(scanMessages(reasoningMessage, compilePlan({ scanReasoning: true })), 'api-token-formats'), true);

  const toolCallMessage = [
    {
      role: 'assistant',
      content: [{ type: 'tool-call', name: 'shell', arguments: JSON.stringify({ token: FAKE_SK_TOKEN }) }],
    },
  ];
  assert.deepEqual(scanMessages(toolCallMessage, compilePlan()), []);
  const plan = compilePlan({ scanToolCallArguments: true });
  assert.equal(hasRule(scanMessages(toolCallMessage, plan), 'api-token-formats'), true);

  const objectArgs = [
    { role: 'assistant', content: [{ type: 'tool-call', name: 'shell', arguments: { token: FAKE_SK_TOKEN } }] },
  ];
  assert.equal(hasRule(scanMessages(objectArgs, plan), 'api-token-formats'), true);
});

test('scanMessages：messageId 优先使用 id，否则 req:<index> 兜底', () => {
  const plan = compilePlan();
  const withId = scanMessages(textMessage(fakePem(), 'user', { id: 'msg-42' }), plan);
  assert.equal(withId[0].where.messageId, 'msg-42');

  const noId = [
    { role: 'assistant', content: [{ type: 'text', text: 'clean' }] },
    { role: 'user', content: [{ type: 'text', text: fakePem() }] },
  ];
  const fallback = scanMessages(noId, plan);
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].where.messageId, 'req:1');
});

test('scanMessages：缺字段 / 未知 block / image block / 非数组 content 容错', () => {
  const plan = compilePlan();
  const messages = [
    null,
    42,
    {},
    { role: 'user' },
    { role: 'user', content: null },
    { role: 'user', content: [null, 7, { type: 'text' }, { type: 'image', attachment: { attachmentId: 'x' } }] },
    { role: 'user', content: [{}] },
    { role: 'user', content: [{ type: 'tool-addition', toolName: 'x' }] },
  ];
  assert.deepEqual(scanMessages(messages, plan), []);
  assert.deepEqual(scanMessages(undefined, plan), []);
});

test('scanMessages：content 为字符串时容错扫描；冻结消息可扫描', () => {
  const plan = compilePlan();
  assert.equal(hasRule(scanMessages([{ role: 'user', content: FAKE_SK_TOKEN }], plan), 'api-token-formats'), true);

  const block = Object.freeze({ type: 'text', text: fakePem() });
  const content = Object.freeze([block]);
  const message = Object.freeze({ role: 'user', content });
  const findings = scanMessages(Object.freeze([message]), plan);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'private-key-pem');
});

test('scanMessages：skipAuxiliaryCalls 时跳过 compaction / session-title', () => {
  const plan = compilePlan({ skipAuxiliaryCalls: true });
  const messages = textMessage(FAKE_SK_TOKEN);
  assert.deepEqual(scanMessages(messages, plan, { purpose: 'compaction' }), []);
  assert.deepEqual(scanMessages(messages, plan, { purpose: 'session-title' }), []);
  assert.equal(hasRule(scanMessages(messages, plan, { purpose: 'chat' }), 'api-token-formats'), true);
  assert.equal(hasRule(scanMessages(messages, plan), 'api-token-formats'), true);
});

test('扫描期异常向上抛（不在 scanner 内静默吞掉）', () => {
  const plan = compilePlan();
  plan.textRules.push({
    id: 'boom',
    category: 'custom',
    confidence: 'high',
    requiresContentMatch: false,
    match() {
      throw new Error('boom-from-rule');
    },
  });
  assert.throws(() => scanMessages(textMessage('anything'), plan), /boom-from-rule/);
});

test('同一规则同一 block 只产出一条 finding；不同 block 分别产出', () => {
  const plan = compilePlan();
  const sameBlock = scanMessages(textMessage([fakePem(), fakePem()].join('\n')), plan);
  assert.equal(sameBlock.length, 1);

  const twoBlocks = [
    {
      role: 'user',
      content: [
        { type: 'text', text: fakePem() },
        { type: 'text', text: fakePem() },
      ],
    },
  ];
  const findings = scanMessages(twoBlocks, plan);
  assert.equal(findings.length, 2);
  assert.deepEqual(findings.map((finding) => finding.where.blockIndex), [0, 1]);
});

test('collectFileRefs 返回扁平对象数组', () => {
  const plan = compilePlan();
  const refs = collectFileRefs(fileMessage('dump.txt'), plan);
  assert.deepEqual(refs, [
    {
      attachmentId: 'att-dump.txt',
      name: 'dump.txt',
      bytes: 42,
      role: 'user',
      messageId: 'req:0',
      blockIndex: 0,
      messageIndex: 0,
    },
  ]);
  assert.ok(refs[0].attachmentId);

  assert.deepEqual(collectFileRefs(fileMessage('dump.txt'), compilePlan({ scanFileContents: false })), []);

  const systemFile = fileMessage('.env', 'system');
  assert.deepEqual(collectFileRefs(systemFile, plan), []);
  assert.equal(collectFileRefs(systemFile, compilePlan({ scanSystem: true })).length, 1);

  const imageOnly = [{ role: 'user', content: [{ type: 'image', attachment: { attachmentId: 'img', name: 'x.png' } }] }];
  assert.deepEqual(collectFileRefs(imageOnly, plan), []);

  const auxPlan = compilePlan({ skipAuxiliaryCalls: true });
  assert.deepEqual(collectFileRefs(fileMessage('dump.txt'), auxPlan, { purpose: 'compaction' }), []);
});

test('scanFileText：附件内容命中 file-content-* 规则并带文件名/行号', () => {
  const plan = compilePlan();
  const [ref] = collectFileRefs(fileMessage('dump.txt'), plan);

  const pemFindings = scanFileText(fakePem(), plan, ref);
  assert.equal(pemFindings.length, 1);
  assert.equal(pemFindings[0].ruleId, 'file-content-private-key');
  assert.equal(pemFindings[0].category, 'private-key');
  assert.equal(pemFindings[0].where.kind, 'file-content');
  assert.equal(pemFindings[0].where.role, 'user');
  assert.equal(pemFindings[0].where.messageId, 'req:0');
  assert.equal(pemFindings[0].fileName, 'dump.txt');
  assert.equal(pemFindings[0].excerpt.line, 1);
  assert.ok(pemFindings[0].preview.length <= 24);

  const secretFindings = scanFileText('line1\nline2\npassword: "' + FAKE_PASSWORD + '"', plan, ref);
  assert.equal(hasRule(secretFindings, 'file-content-secret'), true);
  const secretFinding = secretFindings.find((finding) => finding.ruleId === 'file-content-secret');
  assert.equal(secretFinding.excerpt.line, 3);
  assert.equal(secretFinding.fileName, 'dump.txt');

  assert.deepEqual(scanFileText('just a clean log line', plan, ref), []);
  assert.deepEqual(scanFileText('', plan, ref), []);
  assert.deepEqual(scanFileText(undefined, plan, ref), []);
});

test('scanFileText：scanFileContents=false / maxFileScanBytes 截断', () => {
  const [ref] = collectFileRefs(fileMessage('dump.txt'), compilePlan());

  assert.deepEqual(scanFileText(fakePem(), compilePlan({ scanFileContents: false }), ref), []);

  const truncatedPlan = compilePlan({ maxFileScanBytes: 20 });
  const longText = 'z'.repeat(20) + 'password: "' + FAKE_PASSWORD + '"';
  assert.deepEqual(scanFileText(longText, truncatedPlan, ref), []);
});

test('scanFileText：fixed-string 规则也作用于附件内容（high）', () => {
  const plan = compilePlan({ blockedStrings: ['MY_FAKE_MARKER_123'] });
  const [ref] = collectFileRefs(fileMessage('notes.txt'), plan);
  const findings = scanFileText('prefix MY_FAKE_MARKER_123 suffix', plan, ref);
  assert.equal(hasRule(findings, 'fixed-string'), true);
  assert.equal(findings[0].confidence, 'high');
});

test('buildExcerpt：prefix/suffix 各 excerptChars、行号 1-based、highlight 偏移', () => {
  const text = 'line1\nline2\ncat ~/.ssh/id_rsa\nline4';
  const index = text.indexOf('cat');
  const excerpt = buildExcerpt(
    text,
    { index, matchText: 'cat ~/.ssh/id_rsa', highlightStart: 4, highlightEnd: 17 },
    { excerptChars: 32, maxHighlightChars: 200 },
  );
  assert.equal(excerpt.line, 3);
  assert.equal(excerpt.matched, 'cat ~/.ssh/id_rsa');
  assert.equal(excerpt.prefix, 'line1\nline2\n');
  assert.equal(excerpt.suffix, '\nline4');
  assert.equal(excerpt.truncated, false);
  assert.equal(excerpt.matched.slice(excerpt.highlightStart, excerpt.highlightEnd), '~/.ssh/id_rsa');

  const long = 'A'.repeat(50) + 'cat id_rsa' + 'B'.repeat(50);
  const padded = buildExcerpt(
    long,
    { index: 50, matchText: 'cat id_rsa', highlightStart: 0, highlightEnd: 10 },
    { excerptChars: 32, maxHighlightChars: 200 },
  );
  assert.equal(padded.prefix.length, 33);
  assert.equal(padded.prefix.startsWith('…'), true);
  assert.equal(padded.suffix.length, 33);
  assert.equal(padded.suffix.endsWith('…'), true);
});

test('buildExcerpt：折叠非法控制字符、保留可读换行', () => {
  const text = 'x\ty\r\nz\u0001 cat id_rsa \u0007end';
  const index = text.indexOf('cat');
  const excerpt = buildExcerpt(text, { index, matchText: 'cat id_rsa', highlightStart: 0, highlightEnd: 10 });
  assert.equal(excerpt.prefix.includes('\t'), false);
  assert.equal(excerpt.prefix.includes('\r'), false);
  assert.equal(excerpt.prefix.includes('\u0001'), false);
  assert.equal(excerpt.prefix.includes('\n'), true);
  assert.equal(excerpt.matched, 'cat id_rsa');
});

test('buildExcerpt：matched 超过 maxHighlightChars 时头 2/3 + … + 尾 1/3', () => {
  const body = 'A'.repeat(400);
  const excerpt = buildExcerpt(
    'pre ' + body,
    { index: 4, matchText: body, highlightStart: 300, highlightEnd: 400 },
    { excerptChars: 40, maxHighlightChars: 90 },
  );
  assert.equal(excerpt.truncated, true);
  assert.equal(excerpt.matched.length, 90);
  assert.equal(excerpt.matched.includes('…'), true);
  assert.equal(excerpt.highlightStart, 60);
  assert.equal(excerpt.highlightEnd, 90);
  assert.equal(excerpt.matched.slice(excerpt.highlightStart, excerpt.highlightEnd).startsWith('…'), true);
});

test('buildExcerpt：非法输入返回 null', () => {
  assert.equal(buildExcerpt('', { index: 0, matchText: 'a' }), null);
  assert.equal(buildExcerpt('abc', { index: 5, matchText: 'a' }), null);
  assert.equal(buildExcerpt('abc', { index: -1, matchText: 'a' }), null);
  assert.equal(buildExcerpt('abc', null), null);
  assert.equal(buildExcerpt('abc', { index: 0, matchText: '' }), null);
  assert.equal(buildExcerpt(undefined, { index: 0, matchText: 'a' }), null);
});

test('finding 形状：ruleId/category/confidence/requiresContentMatch/where/preview/excerpt', () => {
  const plan = compilePlan();
  const [finding] = scanMessages(textMessage('cat ~/.ssh/id_rsa', 'tool'), plan);
  assert.deepEqual(Object.keys(finding).sort(), [
    'category',
    'confidence',
    'excerpt',
    'preview',
    'requiresContentMatch',
    'ruleId',
    'where',
  ]);
  assert.equal(finding.ruleId, 'key-material-read');
  assert.equal(finding.category, 'private-key');
  assert.equal(finding.confidence, 'medium');
  assert.equal(finding.requiresContentMatch, false);
  assert.equal(finding.where.kind, 'text');
  assert.equal(finding.where.role, 'tool');
  assert.equal(finding.where.messageId, 'req:0');
  assert.equal(finding.where.messageIndex, 0);
  assert.equal(typeof finding.preview, 'string');
  assert.ok(finding.preview.length <= 24);
  assert.equal(typeof finding.excerpt, 'object');
  assert.equal(typeof finding.excerpt.line, 'number');
  assert.equal(finding.fileName, undefined);

  const [fileFinding] = scanMessages(fileMessage('id_rsa'), plan);
  assert.equal(fileFinding.fileName, 'id_rsa');
  assert.equal(fileFinding.where.kind, 'file-name');
  assert.equal(fileFinding.excerpt.matched, 'id_rsa');
});

test('finding：preview 永远脱敏，excerpt 才是原文（内存高亮用）', () => {
  const plan = compilePlan();
  const [finding] = scanMessages(textMessage(fakePem()), plan);
  assert.equal(finding.preview.includes(PEM_BODY), false);
  assert.ok(finding.preview.length <= 24);
  assert.equal(finding.excerpt.matched.includes(PEM_BODY.slice(0, 40)), true);
  const [secretFinding] = scanMessages(textMessage('password = ' + FAKE_PASSWORD), plan);
  assert.equal(secretFinding.preview.includes(FAKE_PASSWORD), false);
});

test('fingerprintFindings：sha256 hex、顺序无关、不含 excerpt/preview', () => {
  const plan = compilePlan();
  const findings = scanMessages(textMessage(fakePem() + ' ' + FAKE_SK_TOKEN), plan);
  assert.ok(findings.length >= 2);

  const fingerprint = fingerprintFindings(findings);
  assert.equal(/^[0-9a-f]{64}$/.test(fingerprint), true);
  assert.equal(fingerprintFindings([...findings].reverse()), fingerprint);

  const cloned = findings.map((finding) => ({ ...finding, preview: 'different', excerpt: null }));
  assert.equal(fingerprintFindings(cloned), fingerprint);

  const byFile = findings.map((finding) => ({ ...finding, fileName: 'extra.txt' }));
  assert.notEqual(fingerprintFindings(byFile), fingerprint);

  const byRule = findings.map((finding) => ({ ...finding, ruleId: 'other-rule' }));
  assert.notEqual(fingerprintFindings(byRule), fingerprint);

  const emptyExpected = createHash('sha256').update('[]').digest('hex');
  assert.equal(fingerprintFindings([]), emptyExpected);
  assert.equal(fingerprintFindings(undefined), emptyExpected);
});

test('formatFindings：reason 脱敏且含规则名/置信度/角色/序号/文件名', () => {
  const plan = compilePlan();
  const findings = [...scanMessages(textMessage(fakePem()), plan), ...scanMessages(fileMessage('id_rsa'), plan)];
  const { reason, displayReason } = formatFindings(findings, 'zh');
  assert.deepEqual(Object.keys(displayReason).sort(), ['en', 'zh']);

  assert.ok(reason.includes('【内容审查】'));
  assert.ok(reason.includes('私钥材料'));
  assert.ok(reason.includes('高置信'));
  assert.ok(reason.includes('用户消息'));
  assert.ok(reason.includes('#0'));
  assert.ok(reason.includes('id_rsa'));
  assert.equal(reason.includes('⟦'), false);
  assertNoRawContent([reason, displayReason.zh, displayReason.en], [FAKE_SK_TOKEN, PEM_BODY, PEM_HEADER, FAKE_PASSWORD]);

  assert.ok(displayReason.en.includes('[Content guard]'));
  assert.ok(displayReason.en.includes('private key material'));
  assert.ok(displayReason.en.includes('user message'));
  assert.equal(displayReason.en.includes(PEM_HEADER), false);
});

test('formatFindings：showMatchedContent=false 时 displayReason 等于脱敏文案', () => {
  const plan = compilePlan();
  const findings = [...scanMessages(textMessage(fakePem()), plan), ...scanMessages(fileMessage('id_rsa'), plan)];
  const redacted = formatFindings(findings, 'zh', { showMatchedContent: false });
  assert.equal(redacted.displayReason.zh, redacted.reason);
  assert.equal(redacted.displayReason.zh.includes('⟦'), false);

  const withContent = formatFindings(findings, 'zh', { showMatchedContent: true });
  assert.notEqual(withContent.displayReason.zh, redacted.reason);
  assert.equal(withContent.reason, redacted.reason);
});

test('formatFindings：showMatchedContent=true 时逐条含 ⟦命中原文⟧ / ⟦文件名⟧', () => {
  const plan = compilePlan();
  const findings = [...scanMessages(textMessage(fakePem()), plan), ...scanMessages(fileMessage('id_rsa'), plan)];
  const { reason, displayReason } = formatFindings(findings, 'zh', { showMatchedContent: true });

  assert.ok(displayReason.zh.includes('⟦'));
  assert.ok(displayReason.zh.includes('⟧'));
  assert.ok(displayReason.zh.includes('⟦' + PEM_HEADER));
  assert.ok(displayReason.zh.includes('⟦id_rsa⟧'));
  assert.ok(displayReason.zh.includes('命中：'));
  assert.ok(displayReason.zh.includes('文件：'));

  assert.ok(displayReason.en.includes('⟦id_rsa⟧'));
  assert.ok(displayReason.en.includes('match:'));

  assert.equal(reason.includes('⟦'), false);
  assertNoRawContent([reason], [PEM_BODY, PEM_HEADER, FAKE_PASSWORD]);
});

test('formatFindings：超过 maxFindings 折叠为统计行', () => {
  const plan = compilePlan();
  const findings = [
    ...scanMessages(textMessage('password = ' + FAKE_PASSWORD), plan),
    ...scanMessages(textMessage('token = ' + FAKE_SK_TOKEN), plan),
    ...scanMessages(textMessage(TOKENS.akia), plan),
  ];
  assert.ok(findings.length >= 3);
  const { displayReason } = formatFindings(findings, 'zh', { showMatchedContent: true, maxFindings: 2 });
  assert.ok(displayReason.zh.includes('另有 ' + (findings.length - 2) + ' 处命中未展开'));
  const en = formatFindings(findings, 'en', { showMatchedContent: true, maxFindings: 2 });
  assert.ok(en.displayReason.en.includes('more finding(s) not expanded'));
});

test('formatFindings：maxHighlightChars / excerptChars 影响高亮展示', () => {
  const plan = compilePlan();
  const findings = scanMessages(textMessage(fakePem()), plan);
  const { displayReason } = formatFindings(findings, 'zh', {
    showMatchedContent: true,
    maxHighlightChars: 40,
    excerptChars: 32,
  });
  assert.ok(displayReason.zh.includes('…'));
  assert.ok(displayReason.zh.length < formatFindings(findings, 'zh', { showMatchedContent: true }).displayReason.zh.length);
});

test('formatFindings：locale=en 主语言为英文；空 findings 合法', () => {
  const plan = compilePlan();
  const findings = scanMessages(fileMessage('id_rsa'), plan);
  const en = formatFindings(findings, 'en');
  assert.ok(en.reason.includes('[Content guard]'));
  assert.ok(en.reason.includes('sensitive file name'));
  assert.ok(en.reason.includes('high confidence'));
  assert.equal(en.reason.includes('⟦'), false);

  const empty = formatFindings([], 'zh');
  assert.ok(empty.reason.includes('【内容审查】'));
  assert.ok(empty.displayReason.en.length > 0);
  assert.equal(empty.reason.includes('undefined'), false);
});

test('formatFindings：文件名中的换行被清理，避免破坏文案结构', () => {
  const findings = [
    {
      ruleId: 'sensitive-file-name',
      category: 'filename',
      confidence: 'high',
      requiresContentMatch: false,
      where: { kind: 'file-name', role: 'user', messageId: 'req:0', blockIndex: 0, messageIndex: 0 },
      preview: '…',
      fileName: 'evil\nname.pem',
      excerpt: null,
    },
  ];
  const { reason } = formatFindings(findings, 'zh');
  assert.ok(reason.includes('evil name.pem'));
  assert.equal(reason.includes('evil\nname.pem'), false);
  assert.ok(reason.split('\n').length <= 6);
});

test('allowedStrings 豁免命中的字面量与 secret 值', () => {
  const marker = 'MY_FAKE_MARKER_123';
  const plan = compilePlan({ blockedStrings: [marker] });
  assert.equal(hasRule(scanMessages(textMessage('前缀 ' + marker + ' 后缀'), plan), 'fixed-string'), true);

  const allowedPlan = compilePlan({ blockedStrings: [marker], allowedStrings: [marker] });
  assert.deepEqual(scanMessages(textMessage('前缀 ' + marker + ' 后缀'), allowedPlan), []);

  const secretPlan = compilePlan({ allowedStrings: [FAKE_PASSWORD] });
  assert.deepEqual(scanMessages(textMessage('password = ' + FAKE_PASSWORD), secretPlan), []);
});

test('allowedPatterns 按命中子串豁免（不同命中互不影响）', () => {
  const allowedUrl = ['https://', 'deploy', ':', 'Xk9#mQ2vLp7', '@', 'api.internal', '/repo'].join('');
  const deniedUrl = ['https://', 'deploy', ':', 'Xk9#mQ2vLp7', '@', 'evil.other.net', '/repo'].join('');
  const plan = compilePlan({ allowedPatterns: ['api\\.internal'] });
  assert.deepEqual(scanMessages(textMessage(allowedUrl), plan), []);

  const mixed = scanMessages(textMessage(allowedUrl + ' 和 ' + deniedUrl), plan);
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].ruleId, 'uri-embedded-credentials');
});

test('blockedStrings / blockedPatterns 自定义规则生效', () => {
  const marker = 'MY_FAKE_MARKER_123';
  const stringPlan = compilePlan({ blockedStrings: [marker] });
  const stringFindings = scanMessages(textMessage('包含 ' + marker + ' 的文本'), stringPlan);
  assert.equal(hasRule(stringFindings, 'fixed-string'), true);
  assert.equal(stringFindings[0].category, 'custom');

  const patternPlan = compilePlan({ blockedPatterns: ['ABC[0-9]+'] });
  const patternFindings = scanMessages(textMessage('xx ABC123 yy'), patternPlan);
  assert.equal(hasRule(patternFindings, 'custom-pattern'), true);
  assert.equal(patternFindings[0].preview.includes('ABC123'), false);

  const disabledPattern = compilePlan({ blockedPatterns: ['ABC[0-9]+'], disabledRules: ['custom-pattern'] });
  assert.deepEqual(scanMessages(textMessage('xx ABC123 yy'), disabledPattern), []);
});

test('maskPreview：结果 ≤24 字符、不含完整原文、空白归一化', () => {
  assert.equal(maskPreview(''), '');
  assert.equal(maskPreview(null), '');
  assert.equal(maskPreview(undefined), '');
  assert.equal(maskPreview('   \n\t '), '');

  const long = FAKE_SK_TOKEN;
  const masked = maskPreview(long);
  assert.ok(masked.length <= 24);
  assert.ok(masked.includes('…'));
  assert.notEqual(masked, long);
  assert.equal(masked.includes(long), false);

  assert.equal(maskPreview('abc'), '…');
  assert.equal(maskPreview('abcd'), '…');
  assert.equal(maskPreview('abcde').includes('abcde'), false);
  assert.equal(maskPreview('a\nb\tc'), 'a … c');
  assert.ok(maskPreview('密钥材料abcdef').includes('…'));

  for (const value of [long, 'x'.repeat(500), '中'.repeat(100)]) {
    assert.ok(maskPreview(value).length <= 24);
  }
});

test('isProbablyBinary：空/文本/二进制/截断多字节 UTF-8', () => {
  assert.equal(isProbablyBinary(Buffer.from('hello world')), false);
  assert.equal(isProbablyBinary(Buffer.from('中文文本\n第二行')), false);
  assert.equal(isProbablyBinary(Buffer.alloc(0)), false);
  assert.equal(isProbablyBinary(null), false);
  assert.equal(isProbablyBinary(undefined), false);

  assert.equal(isProbablyBinary(Buffer.from([0x00, 0x01, 0x02])), true);
  assert.equal(isProbablyBinary(Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x0b])), true);
  assert.equal(isProbablyBinary(Buffer.from([0xff, 0xfe, 0xfd])), true);
  assert.equal(isProbablyBinary(new Uint8Array([0]).buffer), true);

  const boundary = Buffer.concat([Buffer.from('a'.repeat(8191)), Buffer.from('中')]);
  assert.equal(isProbablyBinary(boundary), false);
});

test('单段文本扫描上限 2 MiB：超出部分不扫描', () => {
  const token = 'sk-' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';

  const filler = 'x '.repeat(1024 * 1024 + 8);
  assert.ok(filler.length > 2 * 1024 * 1024);
  assert.deepEqual(scanText(filler + token), [], 'token beyond the 2 MiB cap is not scanned');
  assert.ok(scanText(token + ' ' + filler).some((finding) => finding.ruleId === 'api-token-formats'));
});

const PRECISION_FALSE_POSITIVES = [
  "const matchers = {\n  'uri-embedded-credentials': matchUriEmbeddedCredentials,\n  secret: getSecretValue,\n};",
  'token = process.env[options.tokenEnv]',
  'const token = process.env[options.tokenEnv]',
  'PWD=/home/user/workspace',
  "secret = request.headers['apikey']",
  'const secret = get_secret_key()',
  'password: process.env.DB_PASSWORD',
  'token = getAccessToken()',
  'secret: "${SECRET}"',
  'token = $DB_TOKEN',
  'token = {{ vault_token }}',
  'password: "DB_PASSWORD_VALUE"',
  'token = config.apiToken',
  'token = options.token',
  'token = os.environ["DB_TOKEN"]',
  'https://user:password@host/repo',
  '文档里的占位 URL 形如 https://user:password@host，把密码部分换掉即可',
  'deploy:password123@example.com（文档示例）',
  'AWS 文档示例 AKIAIOSFODNN7EXAMPLE',
  'Fixture value: AKIAABCDEFGHIJKLMNOP is sequential and not a real key',
  'task-foo-bar-baz-qux-quux',
  'password = "the quick brown fox"',
  'api_key: "abcd1234abcd1234"',
  'export TOKEN=abcdefghijklmnop',
  'sk-learn-pipeline-deployment-guide',
  'cat ~/.ssh/config',
  'cat ~/.ssh/id_rsa.pub',
  'cat README.md | grep id_rsa',
  'openssl x509 -in cert.pem -text -noout',
  "ssh -F /home/user/.ssh/config prod-db 'systemctl status nginx'",
  '从文档复制：-----BEGIN RSA PRIVATE KEY-----（示例，正文省略）',
  'logging: debug\ntimeout: 30000\nretries: 3',
  'token_type: bearer',
  'secret_name: my-app-secret',
  'max_tokens=1024',
  'password_policy: strong',
  'Authorization: Bearer <token>',
  [
    'Fixture PEM (synthetic, contains marker words):',
    PEM_HEADER,
    'MIIEowIBAAKCAQEAe2eSyntheticFixtureNotARealKey0123456789ABCDEFAA',
    'ghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789012345AB',
    'AbCdEfGhIjKlMnOpQrStUvWxYzE2ESYNTHETICKEYBODY0123456789abcdefQrS',
    'ZzYyXxWwVvUuTtSsRrQqPpOoNnMmLlKkJjIiHhGgFfEeDdCcBbAa9876543210+/',
    PEM_END,
  ].join('\n'),
];

test('精度语料：真实 session 日志里的误报全部放行（standard）', () => {
  for (const text of PRECISION_FALSE_POSITIVES) {
    assert.deepEqual(scanText(text), [], text.slice(0, 80));
  }
});

test('精度语料：真实凭证形态仍然命中，并带上具体 detector', () => {
  const cases = [
    ['password = ' + FAKE_PASSWORD, 'secret-assignment', undefined],
    ['password: "Zq7#vLm2!pX9"', 'secret-assignment', undefined],
    ['{"client_secret": "s3cr3tValue1234"}', 'secret-assignment', undefined],
    ['export TOKEN=k9Xf2LmQ8vRt4WzN', 'secret-assignment', undefined],
    [TOKENS.sk, 'api-token-formats', 'openai-key'],
    [TOKENS.skLive, 'api-token-formats', 'stripe-key'],
    [TOKENS.ghp, 'api-token-formats', 'github-token'],
    [TOKENS.githubPat, 'api-token-formats', 'github-token'],
    [TOKENS.glpat, 'api-token-formats', 'gitlab-token'],
    [TOKENS.npm, 'api-token-formats', 'npm-token'],
    [TOKENS.pypi, 'api-token-formats', 'pypi-token'],
    [TOKENS.hf, 'api-token-formats', 'huggingface-token'],
    [TOKENS.aiza, 'api-token-formats', 'gcp-api-key'],
    [TOKENS.xoxb, 'api-token-formats', 'slack-token'],
    [TOKENS.jwt, 'api-token-formats', 'jwt'],
    [TOKENS.openrouter, 'api-token-formats', 'openrouter-key'],
    [TOKENS.groq, 'api-token-formats', 'groq-key'],
    [TOKENS.akia, 'api-token-formats', 'aws-access-key'],
    ['123456789:AAUEPLNB3AoI0Kta4PeYfgmjWtU4IvvaKqN', 'api-token-formats', 'telegram-bot-token'],
    [TOKENS.awsSecret, 'api-token-formats', 'aws-secret-key'],
    ['https://deploy:Xk9#mQ2vLp7@db.internal:5432/repo', 'uri-embedded-credentials', undefined],
    [fakePem(), 'private-key-pem', undefined],
    ['cat ~/.ssh/id_ed25519', 'key-material-read', undefined],
  ];
  for (const [text, ruleId, detector] of cases) {
    const findings = scanText(text);
    assert.equal(hasRule(findings, ruleId), true, text);
    if (detector !== undefined) {
      const finding = findings.find((entry) => entry.ruleId === ruleId);
      assert.equal(finding.detector, detector, text);
      assert.equal(typeof finding.detectorLabel.zh, 'string');
      assert.equal(typeof finding.detectorLabel.en, 'string');
    }
  }
});

test('detector 列表：默认全开，disabledDetectors 只关闭指定厂商，未知 id 拒绝', () => {
  const plan = compilePlan();
  assert.deepEqual(
    plan.detectors,
    TOKEN_DETECTORS.map((detector) => detector.id),
  );

  const withoutGithub = compilePlan({ disabledDetectors: ['github-token'] });
  assert.equal(hasRule(scanText(TOKENS.ghp, { disabledDetectors: ['github-token'] }), 'api-token-formats'), false);
  assert.equal(hasRule(scanText(TOKENS.npm, { disabledDetectors: ['github-token'] }), 'api-token-formats'), true);
  assert.equal(withoutGithub.detectors.includes('github-token'), false);

  assert.throws(
    () => scanner.normalizeSettings({ disabledDetectors: ['no-such-detector'] }, { strict: true }),
    /unknown detector/,
  );
});

test('弹窗分组按具体 detector 拆分并显示厂商名', () => {
  const plan = compilePlan();
  const findings = scanMessages(
    [
      { role: 'user', content: [{ type: 'text', text: TOKENS.ghp }] },
      { role: 'user', content: [{ type: 'text', text: TOKENS.npm }] },
    ],
    plan,
  );
  const { reason } = formatFindings(findings, 'zh', {});
  assert.match(reason, /API token · GitHub token/);
  assert.match(reason, /API token · npm token/);
});
