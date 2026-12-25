import type { ReactNode } from "react";
import { Check } from "lucide-react";

/** A small, safe Markdown renderer for assistant replies (no HTML is ever injected). */
function inlineMarkdown(value: string): ReactNode[] {
  const tokenPattern = /(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|`[^`]+`|\*[^*\n]+\*|_[^_\n]+_|\[[^\]]+\]\((?:https?:\/\/|mailto:)[^)]+\))/g;
  return value.split(tokenPattern).filter(Boolean).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index} className="font-semibold text-ink">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("__") && part.endsWith("__")) {
      return <strong key={index} className="font-semibold text-ink">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("~~") && part.endsWith("~~")) {
      return <del key={index}>{part.slice(2, -2)}</del>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={index} className="assistant-inline-code">{part.slice(1, -1)}</code>;
    }
    if ((part.startsWith("*") && part.endsWith("*")) || (part.startsWith("_") && part.endsWith("_"))) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    const link = part.match(/^\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)]+)\)$/);
    if (link) {
      return <a key={index} href={link[2]} target="_blank" rel="noreferrer" className="assistant-link">{link[1]}</a>;
    }
    return part;
  });
}

type MarkdownBlock =
  | { type: "paragraph" | "quote"; text: string }
  | { type: "heading"; text: string; level: number }
  | { type: "list"; items: string[]; ordered: boolean }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "code"; text: string; language: string }
  | { type: "rule" };

// Ordered-list markers may use Western, Arabic-Indic (٠١٢) or Persian
// extended digits (۰۱۲) — models answering in Persian number their lists
// natively, and \d alone would miss them entirely.
const ORDERED_MARKER = "[0-9\u0660-\u0669\u06F0-\u06F9]+\\.";

function startsBlock(line: string) {
  const value = line.trim();
  return /^```/.test(value) || /^#{1,4}\s/.test(value) || /^>\s?/.test(value) || /^([-*_])\1\1+$/.test(value) || new RegExp(`^(?:[-*+]\\s+|${ORDERED_MARKER}\\s+)`).test(value);
}

function tableCells(line: string) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function parseBlocks(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (!trimmed) { index += 1; continue; }

    if (trimmed.startsWith("```")) {
      const language = trimmed.slice(3).trim();
      index += 1;
      const code: string[] = [];
      while (index < lines.length && !(lines[index] ?? "").trim().startsWith("```")) {
        code.push(lines[index] ?? "");
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", text: code.join("\n"), language });
      continue;
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1]!.length, text: heading[2]! });
      index += 1;
      continue;
    }

    if (/^([-*_])\1\1+$/.test(trimmed)) {
      blocks.push({ type: "rule" });
      index += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quote: string[] = [];
      while (index < lines.length && (lines[index] ?? "").trim().startsWith(">")) {
        quote.push((lines[index] ?? "").trim().replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push({ type: "quote", text: quote.join(" ") });
      continue;
    }

    const nextLine = (lines[index + 1] ?? "").trim();
    const tableDivider = /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/.test(nextLine);
    if (trimmed.includes("|") && tableDivider) {
      const headers = tableCells(trimmed);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && (lines[index] ?? "").trim().includes("|")) {
        rows.push(tableCells(lines[index] ?? ""));
        index += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    const listStart = trimmed.match(new RegExp(`^(?:([-*+])|(${ORDERED_MARKER}))\\s+(.+)$`));
    if (listStart) {
      const ordered = Boolean(listStart[2]);
      const items: string[] = [];
      const itemPattern = new RegExp(`^(?:[-*+]|${ORDERED_MARKER})\\s+(.+)$`);
      while (index < lines.length) {
        const current = (lines[index] ?? "").trim();
        const item = current.match(itemPattern);
        if (item) {
          items.push(item[1]!);
          index += 1;
          continue;
        }
        // Continuation line of the current item (models often wrap long
        // items): fold it into the item instead of a stray paragraph.
        if (!current || current.includes("|") || startsBlock(current)) break;
        items[items.length - 1] += ` ${current}`;
        index += 1;
      }
      blocks.push({ type: "list", items, ordered });
      continue;
    }

    const paragraph: string[] = [trimmed];
    index += 1;
    while (index < lines.length) {
      const next = lines[index] ?? "";
      if (!next.trim() || startsBlock(next)) break;
      paragraph.push(next.trim());
      index += 1;
    }
    blocks.push({ type: "paragraph", text: paragraph.join(" ") });
  }

  return blocks;
}

export function AssistantMessage({ content }: { content: string }) {
  const blocks = parseBlocks(content);
  return (
    <div className="assistant-markdown" dir="auto">
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          const Tag = block.level === 1 ? "h2" : block.level === 2 ? "h3" : "h4";
          return <Tag key={index} className="assistant-markdown-heading">{inlineMarkdown(block.text)}</Tag>;
        }
        if (block.type === "code") {
          return (
            <div key={index} className="assistant-code-block">
              {block.language && <div className="assistant-code-label">{block.language}</div>}
              <pre><code>{block.text}</code></pre>
            </div>
          );
        }
        if (block.type === "list") {
          const List = block.ordered ? "ol" : "ul";
          return <List key={index} className="assistant-markdown-list">{block.items.map((item, itemIndex) => {
          const task = item.match(/^\[([ xX])\]\s+(.*)$/);
          if (task) {
            const done = task[1]!.toLowerCase() === "x";
            return <li key={itemIndex} className={done ? "nx-task-item is-done" : "nx-task-item"}><span className="nx-task-box" aria-hidden="true">{done && <Check size={12} strokeWidth={3} />}</span><span className="nx-task-text">{inlineMarkdown(task[2]!)}</span></li>;
          }
          return <li key={itemIndex}>{inlineMarkdown(item)}</li>;
        })}</List>;
        }
        if (block.type === "table") {
          return (
            <div key={index} className="assistant-table-wrap">
              <table>
                <thead><tr>{block.headers.map((cell, cellIndex) => <th key={cellIndex}>{inlineMarkdown(cell)}</th>)}</tr></thead>
                <tbody>{block.rows.map((row, rowIndex) => <tr key={rowIndex}>{block.headers.map((_, cellIndex) => <td key={cellIndex}>{inlineMarkdown(row[cellIndex] ?? "")}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
        if (block.type === "quote") {
          return <blockquote key={index} className="assistant-markdown-quote">{inlineMarkdown(block.text)}</blockquote>;
        }
        if (block.type === "rule") return <hr key={index} className="assistant-markdown-rule" />;
        return <p key={index}>{inlineMarkdown(block.text)}</p>;
      })}
    </div>
  );
}
