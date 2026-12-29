// One request and everything that was done for it.
import { memo, useEffect, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ChatMessage, ChatMessageBubble, ChatToolCalls } from "@astryxdesign/core/Chat";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Markdown } from "@astryxdesign/core/Markdown";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { Check, Copy, Download, FileText, Stethoscope } from "lucide-react";
import { diagnose } from "./chats.js";
import { t, useT } from "./i18n.js";
import { useApp } from "./store.js";

// An image would be fetched from the web: a tricked model could send text out inside its address.
const MARKDOWN_PARTS = { image: ({ alt, src }) => <Text color="secondary">{t("key_119", alt || src)}</Text> };


function SvgPreview({ code }) {
  const trimmed = code.trim();
  if (!/^<svg[\s>]/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) return null;
  const withXmlns = /\bxmlns\s*=/.test(trimmed)
    ? trimmed
    : trimmed.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(withXmlns)}`;
  const downloadSvg = () => {
    const url = URL.createObjectURL(new Blob([withXmlns], { type: "image/svg+xml;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "image.svg" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="svg-preview" style={{ position: "relative", width: "100%", padding: 12, borderRadius: 12, background: "rgba(127,127,127,0.08)" }}>
      <div style={{ position: "absolute", top: 8, right: 8 }}>
        <IconButton label="Download SVG" tooltip="Download SVG" icon={<Icon icon={Download} size="sm" />} variant="ghost" size="sm" onClick={downloadSvg} />
      </div>
      <img src={uri} alt="SVG preview" style={{ width: "100%", height: "auto", maxHeight: 420, objectFit: "contain", display: "block", margin: "0 auto" }} />
    </div>
  );
}

function Status({ status }) {
  const tr = useT();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.floor((Date.now() - status.since) / 1000));
  return (
    <VStack gap={2} className="status-line">
      <HStack gap={2} vAlign="center">
        <StatusDot variant="accent" label={tr("key_120")} />
        <Text type="supporting" color="secondary" hasTabularNumbers>{tr("key_121", status.text, elapsed)}</Text>
      </HStack>
      {status.preview && <CodeBlock code={status.preview} size="sm" hasCopyButton={false} hasLanguageLabel={false} width="100%" isWrapped className="live-text" />}
    </VStack>
  );
}

const countLines = (diff, sign) => diff.split("\n").filter((l) => l[0] === sign && !l.startsWith(sign.repeat(3))).length || undefined;
const Diff = ({ text }) => <CodeBlock code={text} isDiff size="sm" hasCopyButton={false} width="100%" maxHeight="40vh" isWrapped hasLanguageLabel={false} />;

function toCall({ key, name, target, state, problem, seconds, diff }) {
  return {
    key: String(key), name, target, status: state, errorMessage: problem || undefined, stats: problem && <Text type="supporting" color="secondary">{problem}</Text>,
    duration: seconds >= 1 ? t("key_122", seconds) : undefined,
    ...(diff ? { additions: countLines(diff, "+"), deletions: countLines(diff, "-"), resultDetail: <Diff text={diff} /> } : {}),
  };
}
/* Tool calls that follow each other become one group; remarks stand between them. */
function Steps({ steps }) {
  const groups = [];
  for (const step of steps) {
    if (step.note) groups.push(step);
    else if (Array.isArray(groups.at(-1))) groups.at(-1).push(step);
    else groups.push([step]);
  }
  return groups.map((group) => Array.isArray(group)
    ? <ChatToolCalls key={group[0].key} calls={group.map(toCall)} />
    : <Text key={group.key} type="supporting" color="secondary" className="note">{group.note}</Text>);
}

function Approval({ approval: { title, diff, canAllowAll, answer } }) {
  const tr = useT();
  return (
    <Card className="approval" elevation="low" padding={4} role="group" aria-label={title}>
      <VStack gap={3}>
        <Heading level={3} className="approval-title">{title}</Heading>
        {diff && <Diff text={diff} />}
        <HStack gap={2} wrap="wrap">
          <Button label={tr("key_123")} variant="primary" onClick={() => answer("yes")} />
          {canAllowAll && <Button label={tr("key_124")} onClick={() => answer("all")} />}
          <Button label={tr("key_125")} variant="ghost" onClick={() => answer("no")} />
        </HStack>
      </VStack>
    </Card>
  );
}

function Diagnosis({ diagnosis: { running, problem, scores, total, feedback } }) {
  const tr = useT();
  if (running) return <Status status={{ text: tr("key_126"), since: Date.now() }} />;
  if (problem) return <Banner status="warning" title={problem} />;
  return (
    <Card className="diagnosis" variant="muted">
      <VStack gap={3}>
        <Heading level={3}>{tr("key_127", total)}</Heading>
        {[tr("key_128"), tr("key_129"), tr("key_130")].map((label, i) => (
          <ProgressBar key={label} label={label} value={scores[i]} max={1} hasValueLabel formatValueLabel={(v) => v.toFixed(2)} />
        ))}
        <Text className="preserve">{feedback}</Text>
      </VStack>
    </Card>
  );
}

function Actions({ turn, isLast }) {
  const tr = useT();
  const [copied, setCopied] = useState(false), generating = useApp((s) => s.generating);
  const copy = async () => {
    await navigator.clipboard.writeText(turn.answer);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <HStack gap={1} vAlign="center">
      <IconButton label={tr("key_131")} tooltip={copied ? tr("key_132") : tr("key_131")} icon={<Icon icon={copied ? Check : Copy} size="sm" />} variant="ghost" size="sm" onClick={copy} />
      {isLast && !turn.error && <IconButton label={tr("key_133")} tooltip={tr("key_134")} icon={<Icon icon={Stethoscope} size="sm" />} variant="ghost" size="sm" isDisabled={generating} onClick={diagnose} />}
      {turn.stats && <Text type="supporting" color="secondary" hasTabularNumbers>{tr("key_135", turn.stats.completion_tokens, turn.stats.decode_tok_s)}</Text>}
    </HStack>
  );
}

/* While an answer grows, only its last paragraphs are drawn again: everything up to a blank line outside of code, with
   ordinary text after it, is settled. */
const SVG_ANY = /(?:```[a-zA-Z0-9_-]*[ \t]*\r?\n)?(<svg\b[\s\S]*?<\/svg>)(?:\s*\r?\n?```)?/gi;

const Part = memo(({ text }) => {
  const chunks = [];
  let last = 0;
  for (const match of text.matchAll(SVG_ANY)) {
    const before = text.slice(last, match.index);
    if (before.trim()) {
      chunks.push(<Markdown key={`md-${last}`} className="prose" headingLevelStart={2} contentWidth="100%" components={MARKDOWN_PARTS}>{before}</Markdown>);
    }
    const svg = match[1].trim();
    chunks.push(
      <VStack key={`svg-${match.index}`} gap={2} width="100%">
        <SvgPreview code={svg} />
        <CodeBlock code={svg} language="svg" size="sm" width="100%" />
      </VStack>
    );
    last = match.index + match[0].length;
  }
  const rest = text.slice(last);
  if (rest.trim() || chunks.length === 0) {
    chunks.push(<Markdown key={`md-${last}`} className="prose" headingLevelStart={2} contentWidth="100%" components={MARKDOWN_PARTS}>{rest}</Markdown>);
  }
  return <>{chunks}</>;
});

function Answer({ text, live }) {
  let settled = 0;
  if (live) {
    for (const { index } of text.matchAll(/\n\n(?=[^\s\-*+>|\d])/g)) {
      const prefix = text.slice(0, index);
      const fencesEven = (prefix.match(/^\s*(```|~~~)/gm) || []).length % 2 === 0;
      const svgBalanced = (prefix.match(/<svg\b/gi) || []).length === (prefix.match(/<\/svg>/gi) || []).length;
      if (fencesEven && svgBalanced) settled = index;
    }
  }
  return (
    <div className="answer">
      {settled > 0 && <Part text={text.slice(0, settled)} />}
      <Part text={text.slice(settled)} />
    </div>
  );
}

export const Turn = memo(function Turn({ turn, isLast }) {
  const tr = useT();
  return (
    <>
      <ChatMessage sender="user">
        {turn.files.length > 0 && <HStack gap={1} wrap="wrap" hAlign="end">{turn.files.map((name, i) => <Token key={i} label={name} icon={<Icon icon={FileText} size="sm" />} />)}</HStack>}
        {turn.text && <ChatMessageBubble className="prose preserve">{turn.text}</ChatMessageBubble>}
      </ChatMessage>
      <ChatMessage sender="assistant" avatar={<span className="blossom" style={{ width: 28, height: 28 }} />}>
        <VStack gap={3} width="100%">
          {turn.thoughts && (
            <Collapsible trigger={<Text type="supporting" color="secondary">{tr("key_136", turn.live && !turn.answer)}</Text>} defaultIsOpen={false} chevronPosition="start">
              <Text type="supporting" color="secondary" as="div" className="thoughts preserve">{turn.thoughts}</Text>
            </Collapsible>
          )}
          <Steps steps={turn.steps} />
          {turn.approval && <Approval approval={turn.approval} />}
          {turn.answer && <Answer text={turn.answer} live={turn.live} />}
          {turn.status && !turn.approval && <Status status={turn.status} />}
          {turn.error && <Banner status="error" title={tr("key_137")} description={<span className="preserve">{turn.error}</span>} />}
          {!turn.live && turn.answer && <Actions turn={turn} isLast={isLast} />}
          {turn.diagnosis && <Diagnosis diagnosis={turn.diagnosis} />}
        </VStack>
      </ChatMessage>
    </>
  );
});
