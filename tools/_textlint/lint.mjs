import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lineRange } from './lines.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

const isBreak = (node, { Break, Html }) => node.type === Break || (node.type === Html && /^<br\s*\/?>$/i.test(node.value));

// sentence-length と sentence-splitter は <br> と強制改行 (行末の空白 2 つや \) を文の区切りとみなさず、句点のない文をつなげるため、そこで段落を分ける
function splitAtBreaks(node, syntax) {
  const parts = [[]];
  for (const child of node.children) {
    if (isBreak(child, syntax)) parts.push([]);
    else parts.at(-1).push(child);
  }
  return parts
    .filter((children) => children.length > 0)
    .map((children) => {
      const range = [children[0].range[0], children.at(-1).range[1]];
      const loc = { start: children[0].loc.start, end: children.at(-1).loc.end };
      const raw = node.raw.slice(range[0] - node.range[0], range[1] - node.range[0]);
      return { ...node, parent: node.parent, children, range, loc, raw };
    });
}

function perLine(rule) {
  return (context, options) => {
    const handlers = rule(context, options);
    const { Paragraph } = context.Syntax;
    return {
      ...handlers,
      [Paragraph](node) {
        for (const part of splitAtBreaks(node, context.Syntax)) handlers[Paragraph](part);
      },
    };
  };
}

// prh には文字列の前後に何があるかが渡らないので、先頭と末尾に印を付けて辞書で見分けられるようにする。印の意味は prh.yml に書いてある
function markAround(rule) {
  return (context, options) => {
    const { Code, Paragraph, Header, TableCell } = context.Syntax;
    const mark = (node, step) => {
      const { parent } = node;
      if (!parent) return '';
      const next = parent.children[parent.children.indexOf(node) + step];
      if (next) return next.type === Code ? '`' : isBreak(next, context.Syntax) ? '。' : '';
      return [Paragraph, Header, TableCell].includes(parent.type) ? '。' : mark(parent, step);
    };
    const marked = Object.create(context, {
      getSource: { value: (node) => mark(node, -1) + context.getSource(node) + mark(node, 1) },
      report: {
        value: (node, { message, index }) =>
          context.report(node, new context.RuleError(message, { index: index - mark(node, -1).length })),
      },
    });
    return rule.linter(marked, options);
  };
}

// 文字列の value から字下げ・引用の記号・エスケープなどが落ちた箇所で区切り、どの部分も value と原文の位置が 1 対 1 になるようにする
function alignToSource(node) {
  if (node.children) return { ...node, parent: node.parent, children: node.children.flatMap(alignToSource) };
  const { raw, value } = node;
  if (node.type !== 'Str' || raw === value) return [node];
  const parts = [];
  let from = 0;
  for (let to = 0; to < value.length; ) {
    const entity = /^&#?\w+;/.exec(raw.slice(from))?.[0];
    const decoded = entity !== undefined && !value.startsWith(entity, to);
    if (!decoded && from < raw.length && raw[from] !== value[to]) {
      from++;
      continue;
    }
    const char = decoded ? String.fromCodePoint(value.codePointAt(to)) : value[to];
    const length = decoded ? entity.length : 1;
    const last = parts.at(-1);
    if (last && last.to === from && !decoded) {
      last.value += char;
      last.to += length;
    } else {
      parts.push({ value: char, from, to: from + length });
    }
    from += length;
    to += char.length;
  }
  return parts.map((part) => ({
    ...node,
    parent: node.parent,
    value: part.value,
    raw: raw.slice(part.from, part.to),
    range: [node.range[0] + part.from, node.range[0] + part.to],
  }));
}

// ja-no-redundant-expression は value をつなげた文字列で探し、見つけた位置を原文に直すときに落ちた文字を数えないので、行がずれる
function alignPositions(rule) {
  return (context, options) => {
    const handlers = rule.linter(context, options);
    const { Paragraph } = context.Syntax;
    return { ...handlers, [Paragraph]: (node) => handlers[Paragraph](alignToSource(node)) };
  };
}

const wrappers = { 'sentence-length': perLine, 'ja-no-redundant-expression': alignPositions, prh: markAround };

// 何も指摘せず、文の範囲を ranges に集めるルール
function collectSentences(splitAST, ranges) {
  return ({ Syntax }) => ({
    [Syntax.Paragraph](node) {
      for (const part of splitAtBreaks(node, Syntax)) {
        ranges.push(...splitAST(part).children.filter(({ type }) => type === 'Sentence').map(({ range }) => range));
      }
    },
    [Syntax.Header](node) {
      ranges.push(node.range);
    },
  });
}

// prh は rules がなければ何も指摘せず、pattern がなければ expected をパターンにする。どちらも綴りを誤ると黙って 0 件になる
function checkDictionary(prh, path) {
  const { rules } = prh.fromYAMLFilePath(path);
  if (!rules?.length) throw new Error(`${path} に rules がないか、空です`);
  const broken = rules.find(({ raw }) => !raw.pattern && !raw.patterns);
  if (broken) throw new Error(`${path} の「${broken.expected}」に pattern か patterns がありません`);
}

// textlint の loadTextlintrc は設定を読めないとルールなしで続けて 0 件になるので、設定とルールを自分で読む
export function createProseLinter(modulesDir) {
  const require = createRequire(join(modulesDir, 'package.json'));
  const load = (name) => {
    const module = require(name);
    return module.default ?? module;
  };
  const { createLinter } = require('textlint');
  const { TextlintKernelDescriptor } = require('@textlint/kernel');
  const configPath = join(here, '.textlintrc.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  if (Object.keys(config.rules ?? {}).length === 0) throw new Error(`${configPath} に rules がないか、空です`);
  // ルールが使うものと同じバージョンを読む
  const requireFrom = (name) => createRequire(require.resolve(name));
  for (const path of config.rules.prh?.rulePaths ?? []) {
    checkDictionary(requireFrom('textlint-rule-prh')('prh'), join(here, path));
  }
  const { splitAST } = requireFrom('textlint-rule-sentence-length')('sentence-splitter');
  const sentences = [];
  const linter = createLinter({
    descriptor: new TextlintKernelDescriptor({
      configBaseDir: here,
      rules: [
        ...Object.entries(config.rules).map(([ruleId, options]) => {
          const rule = load(`textlint-rule-${ruleId}`);
          return { ruleId, rule: wrappers[ruleId]?.(rule) ?? rule, options };
        }),
        { ruleId: 'sentences', rule: collectSentences(splitAST, sentences) },
      ],
      filterRules: [],
      plugins: [{ pluginId: 'markdown', plugin: load('@textlint/textlint-plugin-markdown') }],
    }),
  });

  // 変更した行と重なるかは、指摘の行ではなく、指摘を含む文の行 (scope) で決める
  return async (text) => {
    sentences.length = 0;
    const { messages } = await linter.lintText(text, 'text.md');
    return (
      messages
        // 100 字は日本語の文の目安なので、英語だけの文には当てはめない
        .filter(({ ruleId, range }) => ruleId !== 'sentence-length' || japanese.test(text.slice(...range)))
        .map(({ ruleId, message, range }) => {
          const sentence = sentences.find(([start, end]) => start <= range[0] && range[0] < end);
          return { ruleId, message, ...lineRange(text, range), scope: lineRange(text, sentence ?? range) };
        })
    );
  };
}
