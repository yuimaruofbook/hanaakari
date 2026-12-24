// The window: history on the left, the conversation and the message field on the right.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Button } from "@astryxdesign/core/Button";
import { ChatLayout, ChatMessageList } from "@astryxdesign/core/Chat";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { InternationalizationProvider } from "@astryxdesign/core/i18n";
import ja from "@astryxdesign/core/locales/ja-JP.generated.js";
import { Theme } from "@astryxdesign/core/theme";
import { Calculator, FileCode, Lightbulb, Mail, Moon, Plug, SquarePen, Sun, Trash2 } from "lucide-react";
import { sakuraTheme } from "../theme/sakura.js";
import { sendMessage, stop } from "./agent.js";
import { attach, deleteChat, newChat, openChat, refreshHistory, showFolder, useFolder } from "./chats.js";
import { Composer } from "./composer.jsx";
import { api, refreshStatus } from "./model.js";
import { app, set, setting, useApp } from "./store.js";
import { Turn } from "./turn.jsx";
import "./style.css";

const EXAMPLES = [
  [FileCode, "コードを書く", "画像を日付別に整理するPythonスクリプト", "フォルダ内の画像を撮影日ごとのフォルダに整理するPythonスクリプトを書いてください。"],
  [Calculator, "数学の証明", "素数が無限にあることを順を追って証明", "素数が無限に存在することを、順を追って証明してください。"],
  [Mail, "文章を書く", "日程変更をお願いする丁寧なメール", "打ち合わせの日程変更をお願いする、丁寧なビジネスメールを書いてください。"],
  [Lightbulb, "わかりやすく説明", "量子コンピュータを中学生向けに", "量子コンピュータの仕組みを、中学生にもわかるように説明してください。"],
];

function Welcome() {
  return (
    <VStack gap={6} hAlign="center" width="100%" maxWidth={680} padding={4}>
      <VStack gap={2} hAlign="center">
        <span className="blossom" style={{ width: 72, height: 72 }} />
        <Heading level={1} type="display-2">花明かり</Heading>
        <Text color="secondary">このPCだけで動くAIです。会話はPCの中だけに保存されます。</Text>
      </VStack>
      <Grid columns={2} gap={3} width="100%">
        {EXAMPLES.map(([icon, title, subtitle, prompt]) => (
          <ClickableCard key={title} label={title} className="starter" padding={4} onClick={() => sendMessage(prompt)}>
            <HStack gap={3}>
              <Icon icon={icon} color="accent" />
              <VStack gap={0.5}>
                <Text type="label" weight="semibold">{title}</Text>
                <Text type="supporting" color="secondary">{subtitle}</Text>
              </VStack>
            </HStack>
          </ClickableCard>
        ))}
      </Grid>
    </VStack>
  );
}

function ModelStatus() {
  const awake = useApp((s) => s.awake), waking = useApp((s) => s.waking), gpu = useApp((s) => s.gpu);
  const text = waking && !awake ? "読み込み中…" : !awake ? "モデルは休止中" : gpu?.used ? `動作中・メモリ ${gpu.used.toFixed(1)}GB` : "動作中";
  return (
    <HStack gap={2} vAlign="center" title={awake && gpu?.name ? `${gpu.name} の使用量（他のソフトの分も含む）` : "入力を始めると、モデルを読み込みます"}>
      <StatusDot variant={awake ? "success" : waking ? "warning" : "neutral"} label={text} />
      <Text type="supporting" color="secondary" className="model-status">{text}</Text>
    </HStack>
  );
}

function Connect({ isOpen, onOpenChange }) {
  const { port } = useApp((s) => s.config);
  const python = `from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:${port}/v1", api_key="fermion-local")
reply = client.chat.completions.create(
    model="neutrino-2",
    messages=[{"role": "user", "content": "こんにちは"}],
)
print(reply.choices[0].message.content)`;
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={620}>
      <DialogHeader title="他のアプリから接続" subtitle="OpenAI互換のAPIです。モデルの読み込み中だけ使えます。" onOpenChange={onOpenChange} />
      <VStack gap={3}>
        <CodeBlock code={`BASE_URL: http://127.0.0.1:${port}/v1\nAPI_KEY : fermion-local\nMODEL   : neutrino-2`} title="接続先" hasLanguageLabel={false} width="100%" />
        <CodeBlock code={python} language="python" title="Python の例" width="100%" />
      </VStack>
    </Dialog>
  );
}

function Sidebar() {
  const chats = useApp((s) => s.chats), chatId = useApp((s) => s.chatId), theme = useApp((s) => s.theme);
  const [connecting, setConnecting] = useState(false), [deleting, setDeleting] = useState(null);
  const dark = theme === "dark";
  return (
    <SideNav
      header={<SideNavHeading heading="花明かり" icon={<span className="blossom" style={{ width: 28, height: 28 }} />} />}
      topContent={<Button label="新しい会話" icon={<Icon icon={SquarePen} />} variant="primary" width="100%" onClick={newChat} />}
      footer={
        <VStack gap={1}>
          <HStack vAlign="center">
            <StackItem size="fill"><ModelStatus /></StackItem>
            <IconButton label={dark ? "昼の桜に切り替え" : "夜桜に切り替え"} tooltip={dark ? "昼の桜に切り替え" : "夜桜に切り替え"} icon={<Icon icon={dark ? Sun : Moon} />} variant="ghost" size="sm"
              onClick={() => setting("theme", dark ? "light" : "dark")} />
            <IconButton label="他のアプリから接続" tooltip="他のアプリから接続" icon={<Icon icon={Plug} />} variant="ghost" size="sm" onClick={() => setConnecting(true)} />
          </HStack>
          <Text type="supporting" size="2xs" color="secondary">Powered by Neutrino, Fermion Research</Text>
        </VStack>
      }>
      <SideNavSection title="会話履歴">
        {chats.map((chat) => (
          <SideNavItem key={chat.id} label={chat.title} className="chat-row" isSelected={chat.id === chatId} onClick={() => openChat(chat.id)}
            actions={<IconButton label={`「${chat.title}」を削除`} className="chat-delete" icon={<Icon icon={Trash2} size="sm" />} variant="ghost" size="sm" onClick={() => setDeleting(chat)} />} />
        ))}
      </SideNavSection>
      <Connect isOpen={connecting} onOpenChange={setConnecting} />
      <AlertDialog isOpen={!!deleting} onOpenChange={() => setDeleting(null)} title="この会話を削除しますか？" description={`「${deleting?.title}」は元に戻せません。`}
        actionLabel="削除する" cancelLabel="やめる" onAction={() => { deleteChat(deleting.id); setDeleting(null); }} />
    </SideNav>
  );
}

const SHOWN = 10;  // requests; the older ones of a long conversation took a third of the window's memory
function Conversation() {
  const turns = useApp((s) => s.turns), generating = useApp((s) => s.generating), chatId = useApp((s) => s.chatId);
  const [more, setMore] = useState(0);
  useEffect(() => setMore(0), [chatId]);
  const hidden = Math.max(0, turns.length - SHOWN - more);
  return (
    <ChatLayout density="spacious" composer={<Composer />} emptyState={<Welcome />} scrollButton={turns.length ? undefined : null} className={turns.length ? "" : "petals"}>
      {turns.length > 0 && (
        <ChatMessageList isStreaming={generating} align="top" gap={6}>
          {hidden > 0 && <Button label={`前のやり取りを表示（あと${hidden}件）`} variant="ghost" size="sm" className="earlier" onClick={() => setMore(more + SHOWN)} />}
          {turns.slice(hidden).map((turn) => <Turn key={turn.id} turn={turn} isLast={turn === turns.at(-1)} />)}
        </ChatMessageList>
      )}
    </ChatLayout>
  );
}

function App() {
  const theme = useApp((s) => s.theme);
  useEffect(() => {  // the title bar of the window
    api.caption(...(theme === "dark" ? ["#17121b", "#f6ebef"] : ["#fdecf0", "#33252a"]));
  }, [theme]);
  return (
    <InternationalizationProvider locale="ja-JP" messages={{ "ja-JP": ja }}>
      <Theme theme={sakuraTheme} mode={theme}>
        <AppShell sideNav={<Sidebar />} variant="elevated"><VStack height="100%"><Conversation /></VStack></AppShell>
      </Theme>
    </InternationalizationProvider>
  );
}

async function start() {
  const config = await api.config();
  set({ config: { ...config, sizes: Object.fromEntries(config.sizes.map((size) => [size.name, size])) } });
  createRoot(document.getElementById("root")).render(<App />);
  if (app.folder) useFolder(app.folder);
  refreshHistory();
  refreshStatus();
  setInterval(() => { if (app.awake && !app.generating) refreshStatus(); }, 8000);  // it unloads itself when idle
}
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  const handled = e.defaultPrevented;  // the message field takes files itself
  e.preventDefault();
  if (!handled && e.dataTransfer.files.length) attach([...e.dataTransfer.files]);
});
start();

export { answer } from "./model.js";  // the window calls it
export { api, app, openChat, setting, stop, useFolder };  // for tests/window.js
