'use client';

import React from 'react';

/** Render inline markdown an toàn (in đậm **...**, inline code `...`, in nghiêng *...*) */
function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return tokens.map((token, i) => {
    if (!token) return null;
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={i}
          className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-amber-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={i} className="font-bold text-white">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      return (
        <em key={i} className="italic text-slate-200">
          {token.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={i}>{token}</React.Fragment>;
  });
}

export function MarkdownMessage({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Khối code ```...```
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="my-2 overflow-x-auto rounded-xl border border-slate-700/80 bg-slate-950 p-3 font-mono text-[11.5px] leading-relaxed text-amber-200"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    // Danh sách đánh số (1. 2. 3.)
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: { num: string; text: string }[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const match = lines[i].match(/^\s*(\d+)\.\s+(.*)$/);
        if (match) {
          items.push({ num: match[1], text: match[2] });
        }
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-2 space-y-2">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2.5 text-[13px] leading-relaxed">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/20 font-mono text-[11px] font-extrabold text-amber-300">
                {item.num}
              </span>
              <span className="flex-1 text-slate-200">
                {renderInline(item.text)}
              </span>
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Danh sách gạch đầu dòng (- hoặc *)
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 space-y-1.5 pl-1">
          {items.map((text, idx) => (
            <li key={idx} className="flex items-start gap-2 text-[13px] leading-relaxed">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
              <span className="flex-1 text-slate-200">
                {renderInline(text)}
              </span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Tiêu đề (# / ## / ###)
    const headingMatch = line.match(/^\s*#{1,3}\s+(.*)$/);
    if (headingMatch) {
      blocks.push(
        <p
          key={`h-${i}`}
          className="mt-2.5 mb-1 text-[13.5px] font-extrabold text-amber-300"
        >
          {renderInline(headingMatch[1])}
        </p>
      );
      i += 1;
      continue;
    }

    // Dòng trống
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Đoạn văn thường
    blocks.push(
      <p key={`p-${i}`} className="my-1.5 text-[13px] leading-relaxed text-slate-200">
        {renderInline(line)}
      </p>
    );
    i += 1;
  }

  return <div className="space-y-0.5 break-words">{blocks}</div>;
}
