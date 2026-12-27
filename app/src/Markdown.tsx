import { memo, useRef } from "react";
import ReactMarkdown, { Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { CopyButton } from "./ui";

function CodeBlock({ children }: { children?: React.ReactNode }) {
  const pre = useRef<HTMLPreElement>(null);
  return (
    <div className="code-block">
      <pre ref={pre}>{children}</pre>
      <CopyButton label="Copy code" text={() => pre.current?.textContent ?? ""} />
    </div>
  );
}

const COMPONENTS: Components = {
  a: ({ href, children }) => (
    <a href={href} title={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  // Never loaded: a page could trick a bot into an image address that carries your data away.
  img: ({ src, alt }) =>
    typeof src === "string" ? (
      <a href={src} title={src} target="_blank" rel="noreferrer">
        {alt || "Image"}
      </a>
    ) : null,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  table: ({ children }) => (
    <div className="table-wrap">
      <table>{children}</table>
    </div>
  ),
};

const PLUGINS = [remarkGfm, remarkBreaks];

/** Raw HTML in a reply shows as text; it never runs. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
