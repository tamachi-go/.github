import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lineRange } from './lines.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

// sentence-length は <br> と強制改行 (行末の空白 2 つや \) を文の区切りとみなさず、句点のない文をつなげて数えるため、そこで段落を分けて渡す
function splitAtBreaks(rule) {
  return (context, options) => {
    const handlers = rule(context, options);
    const { Paragraph, Break, Html } = context.Syntax;
    const isBreak = (node) => node.type === Break || (node.type === Html && /^<br\s*\/?>$/i.test(node.value));
    return {
      ...handlers,
      [Paragraph](node) {
        const parts = [[]];
        for (const child of node.children) {
          if (isBreak(child)) parts.push([]);
          else parts.at(-1).push(child);
        }
        for (const children of parts.filter((part) => part.length > 0)) {
          const range = [children[0].range[0], children.at(-1).range[1]];
          const loc = { start: children[0].loc.start, end: children.at(-1).loc.end };
          const raw = node.raw.slice(range[0] - node.range[0], range[1] - node.range[0]);
          handlers[Paragraph]({ ...node, parent: node.parent, children, range, loc, raw });
        }
      },
    };
  };
}

// prh にはインラインコードの中身も有無も渡らないので、直後の文字列の先頭に ` を付けて、コマンドが目的語かを辞書で見分けられるようにする
function markAfterCode(rule) {
  return (context, options) => {
    const { Code } = context.Syntax;
    const mark = (node) => {
      const siblings = node.parent?.children ?? [];
      return siblings[siblings.indexOf(node) - 1]?.type === Code ? '`' : '';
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

const wrappers = { 'sentence-length': splitAtBreaks, prh: markAfterCode };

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
      rules: Object.entries(config.rules).map(([ruleId, options]) => {
        const rule = load(`textlint-rule-${ruleId}`);
        return { ruleId, rule: wrappers[ruleId]?.(rule) ?? rule, options };
      }),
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
