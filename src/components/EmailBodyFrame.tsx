import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";

interface EmailBodyFrameProps {
  html?: string;
  text?: string;
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const buildSrcDoc = (html?: string, text?: string) => {
  const content = html?.trim()
    ? DOMPurify.sanitize(html, {
        ADD_ATTR: ["target"],
        FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "input", "textarea", "select", "button", "meta", "link", "base"],
        ALLOW_DATA_ATTR: false,
      })
    : `<div style="white-space:pre-wrap">${escapeHtml(text || "").replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>')}</div>`;
  return `<!doctype html><html><head><meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'" />
    <style>
      html { margin:0 !important; padding:0 !important; width:100% !important; overflow-x:auto !important; }
      body { margin:0 !important; padding:8px !important; width:auto !important; min-width:0 !important; max-width:none !important; overflow:visible !important; box-sizing:border-box !important; background:hsl(var(--email-paper)) ; color:hsl(var(--email-ink)); font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif; }
      #afuchat-message-body { display:flow-root; min-width:0; overflow-wrap:anywhere; }
      img, video { max-width:100%; height:auto; }
      table { border-collapse:collapse; }
      td, th, a { overflow-wrap:anywhere; }
      a { color:hsl(var(--primary)); }
      pre { white-space:pre-wrap; overflow-wrap:anywhere; }
      blockquote { margin-inline:12px; }
    </style></head><body><main id="afuchat-message-body">${content}</main></body></html>`;
};

export const EmailBodyFrame = ({ html, text }: EmailBodyFrameProps) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const cleanupRef = useRef<(() => void) | undefined>();
  const [height, setHeight] = useState(120);
  const srcDoc = useMemo(() => buildSrcDoc(html, text), [html, text]);

  const observeContent = useCallback(() => {
    cleanupRef.current?.();
    const frame = iframeRef.current;
    const doc = frame?.contentDocument;
    const body = doc?.body;
    if (!frame || !doc || !body) return;

    const tokens = getComputedStyle(frame);
    for (const token of ["--email-paper", "--email-ink", "--primary"]) {
      doc.documentElement.style.setProperty(token, tokens.getPropertyValue(token));
    }
    doc.querySelectorAll("a").forEach((link) => {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    });

    let pending = 0;
    const measure = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        // Measure content, not the document viewport: otherwise height grows on each update.
        const contentBottom = Math.max(body.getBoundingClientRect().bottom, ...Array.from(body.querySelectorAll("*")).map((element) => element.getBoundingClientRect().bottom));
        const nextHeight = Math.max(60, Math.ceil(contentBottom + 24));
        setHeight((previous) => previous === nextHeight ? previous : nextHeight);
      });
    };
    const resize = new ResizeObserver(measure);
    resize.observe(body);
    resize.observe(frame);
    const mutation = new MutationObserver(measure);
    mutation.observe(body, { childList: true, subtree: true, attributes: true, characterData: true });
    doc.addEventListener("load", measure, true);
    doc.fonts?.ready.then(measure);
    measure();
    cleanupRef.current = () => {
      cancelAnimationFrame(pending);
      resize.disconnect();
      mutation.disconnect();
      doc.removeEventListener("load", measure, true);
    };
  }, []);

  useEffect(() => () => cleanupRef.current?.(), []);

  return (
    <div className="w-full min-w-0 max-w-full overflow-hidden">
      <iframe
        ref={iframeRef}
        title="Email content"
        sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"
        srcDoc={srcDoc}
        onLoad={observeContent}
        className="block w-full max-w-full border-0 bg-background"
        style={{ height }}
      />
    </div>
  );
};
