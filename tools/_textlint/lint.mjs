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

// prh には文字列の前に何があるかが渡らないので、先頭に印を付けて辞書で見分けられるようにする。印の意味は prh.yml に書いてある
function markStart(rule) {
  return (context, options) => {
    const { Code, Paragraph, Header, TableCell } = context.Syntax;
    const mark = (node) => {
      const { parent } = node;
      if (!parent) return '';
      const previous = parent.children[parent.children.indexOf(node) - 1];
      if (previous) return previous.type === Code ? '`' : isBreak(previous, context.Syntax) ? '。' : '';
      return [Paragraph, Header, TableCell].includes(parent.type) ? '。' : mark(parent);
    };
    const marked = Object.create(context, {
      getSource: { value: (node) => mark(node) + context.getSource(node) },
      report: {
        value: (node, { message, index }) =>
          context.report(node, new context.RuleError(message, { index: index - mark(node).length })),
      },
    });
    return rule.linter(marked, options);
  };
}

const wrappers = { 'sentence-length': perLine, prh: markStart };

// textlint の loadTextlintrc は設定を読めないとルールなしで続けて 0 件になるので、設定とルールを自分で読む
export function createProseLinter(modulesDir) {
  const require = createRequire(join(modulesDir, 'package.json'));
  const load = (name) => {
    const module = require(name);
    return module.default ?? module;
  };
  const { createLinter } = require('textlint');
  const { TextlintKernelDescriptor } = require('@textlint/kernel');
  const config = JSON.parse(readFileSync(join(here, '.textlintrc.json'), 'utf8'));
  const linter = createLinter({
    descriptor: new TextlintKernelDescriptor({
      configBaseDir: here,
      rules: [
        ...Object.entries(config.rules).map(([ruleId, options]) => {
          const rule = load(`textlint-rule-${ruleId}`);
          return { ruleId, rule: wrappers[ruleId]?.(rule) ?? rule, options };
        }),
      ],
      filterRules: [],
      plugins: [{ pluginId: 'markdown', plugin: load('@textlint/textlint-plugin-markdown') }],
    }),
  });

  return async (text) => {
    const { messages } = await linter.lintText(text, 'text.md');
    return (
      messages
        // 100 字は日本語の文の目安なので、英語だけの文には当てはめない
        .filter(({ ruleId, range }) => ruleId !== 'sentence-length' || japanese.test(text.slice(...range)))
        .map(({ ruleId, message, range }) => ({ ruleId, message, ...lineRange(text, range) }))
    );
  };
}
