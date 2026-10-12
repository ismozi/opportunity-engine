import { Markdown } from "../../../components/markdown";
/** Extend the shared safe renderer with fenced code and tables for conversations. */
export function ChatMarkdown({ source }: { source: string }) {
  const chunks = source.split(/(```[^\n]*\n[\s\S]*?(?:```|$))/g);
  return <div className="chat-markdown">{chunks.map((chunk, i) => {
    if (chunk.startsWith("```")) {
      const first = chunk.indexOf("\n");
      return <div className="chat-code" key={i}><span>{chunk.slice(3, first) || "Code"}</span><pre><code>{chunk.slice(first + 1).replace(/```$/, "").trimEnd()}</code></pre></div>;
    }
    const lines = chunk.split("\n");
    const blocks: React.ReactNode[] = []; let text: string[] = [];
    const flush = () => { if (text.length) blocks.push(<Markdown key={`t${blocks.length}`} source={text.join("\n")} />); text = []; };
    for (let j = 0; j < lines.length; j++) {
      if (lines[j]?.includes("|") && /^\s*\|?\s*:?-{3,}/.test(lines[j + 1] ?? "")) {
        flush(); const cells = (s: string) => s.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
        const head = cells(lines[j]!); j += 2; const rows: string[][] = [];
        while (j < lines.length && lines[j]!.includes("|")) rows.push(cells(lines[j++]!)); j--;
        blocks.push(<div className="chat-table" key={`table${j}`} tabIndex={0}><table><thead><tr>{head.map((c,k) => <th key={k}>{c}</th>)}</tr></thead><tbody>{rows.map((row,k) => <tr key={k}>{row.map((c,l) => <td key={l}>{c}</td>)}</tr>)}</tbody></table></div>);
      } else text.push(lines[j]!);
    }
    flush(); return <div key={i}>{blocks}</div>;
  })}</div>;
}
