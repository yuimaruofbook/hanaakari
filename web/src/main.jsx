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
import { Calculator, FileCode, Languages, Lightbulb, Mail, Moon, Plug, SquarePen, Sun, Trash2 } from "lucide-react";
import { sakuraTheme } from "../theme/sakura.js";
import { sendMessage, stop } from "./agent.js";
import { attach, deleteChat, newChat, openChat, refreshHistory, showFolder, useFolder } from "./chats.js";
import { Composer } from "./composer.jsx";
import { useT } from "./i18n.js";
import { api, refreshStatus } from "./model.js";
import { app, set, setting, useApp } from "./store.js";
import { Turn } from "./turn.jsx";
import "./style.css";

const EXAMPLES = [
  [FileCode, "key_084", "key_085", "key_086"],
  [Calculator, "key_087", "key_088", "key_089"],
  [Mail, "key_090", "key_091", "key_092"],
  [Lightbulb, "key_093", "key_094", "key_095"],
];

function Welcome() {
  const t = useT();
  return (
    <VStack gap={6} hAlign="center" width="100%" maxWidth={680} padding={4}>
      <VStack gap={2} hAlign="center">
        <span className="blossom" style={{ width: 72, height: 72 }} />
        <Heading level={1} type="display-2">{t("key_096")}</Heading>
        <Text color="secondary">{t("key_097")}</Text>
      </VStack>
      <Grid columns={2} gap={3} width="100%">
        {EXAMPLES.map(([icon, titleKey, subtitleKey, promptKey]) => (
          <ClickableCard key={titleKey} label={t(titleKey)} className="starter" padding={4} onClick={() => sendMessage(t(promptKey))}>
            <HStack gap={3}>
              <Icon icon={icon} color="accent" />
              <VStack gap={0.5}>
                <Text type="label" weight="semibold">{t(titleKey)}</Text>
                <Text type="supporting" color="secondary">{t(subtitleKey)}</Text>
              </VStack>
            </HStack>
          </ClickableCard>
        ))}
      </Grid>
    </VStack>
  );
}

function ModelStatus() {
  const t = useT();
  const awake = useApp((s) => s.awake), waking = useApp((s) => s.waking), gpu = useApp((s) => s.gpu);
  const text = waking && !awake ? t("key_098") : !awake ? t("key_099") : gpu?.used ? t("key_100", gpu.used) : t("key_101");
  return (
    <HStack gap={2} vAlign="center" title={awake && gpu?.name ? t("key_102", gpu.name) : t("key_103")}>
      <StatusDot variant={awake ? "success" : waking ? "warning" : "neutral"} label={text} />
      <Text type="supporting" color="secondary" className="model-status">{text}</Text>
    </HStack>
  );
}

function Connect({ isOpen, onOpenChange }) {
  const t = useT();
  const { port } = useApp((s) => s.config);
  const python = `from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:${port}/v1", api_key="fermion-local")
reply = client.chat.completions.create(
    model="neutrino-2",
    messages=[{"role": "user", "content": "${t("key_104")}"}],
)
print(reply.choices[0].message.content)`;
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={620}>
      <DialogHeader title={t("key_105")} subtitle={t("key_106")} onOpenChange={onOpenChange} />
      <VStack gap={3}>
        <CodeBlock code={`BASE_URL: http://127.0.0.1:${port}/v1
API_KEY : fermion-local
MODEL   : neutrino-2`} title={t("key_139")} hasLanguageLabel={false} width="100%" />
        <CodeBlock code={python} language="python" title={t("key_107")} width="100%" />
      </VStack>
    </Dialog>
  );
}

function Sidebar() {
  const t = useT();
  const chats = useApp((s) => s.chats), chatId = useApp((s) => s.chatId), theme = useApp((s) => s.theme), lang = useApp((s) => s.lang);
  const [connecting, setConnecting] = useState(false), [deleting, setDeleting] = useState(null);
  const dark = theme === "dark";
  return (
    <SideNav
      header={<SideNavHeading heading={t("key_096")} icon={<span className="blossom" style={{ width: 28, height: 28 }} />} />}
      topContent={<Button label={t("key_108")} icon={<Icon icon={SquarePen} />} variant="primary" width="100%" onClick={newChat} />}
      footer={
        <VStack gap={1}>
          <HStack vAlign="center">
            <StackItem size="fill"><ModelStatus /></StackItem>
            <IconButton label={t("key_138")} tooltip={t("key_138")} icon={<Icon icon={Languages} />} variant="ghost" size="sm"
              onClick={() => setting("lang", lang === "ja" ? "en" : "ja")} />
            <IconButton label={dark ? t("key_109") : t("key_110")} tooltip={dark ? t("key_109") : t("key_110")} icon={<Icon icon={dark ? Sun : Moon} />} variant="ghost" size="sm"
              onClick={() => setting("theme", dark ? "light" : "dark")} />
            <IconButton label={t("key_105")} tooltip={t("key_105")} icon={<Icon icon={Plug} />} variant="ghost" size="sm" onClick={() => setConnecting(true)} />
          </HStack>
          <Text type="supporting" size="2xs" color="secondary">Powered by Neutrino, Fermion Research</Text>
        </VStack>
      }>
      <SideNavSection title={t("key_111")}>
        {chats.map((chat) => (
          <SideNavItem key={chat.id} label={chat.title} className="chat-row" isSelected={chat.id === chatId} onClick={() => openChat(chat.id)}
            actions={<IconButton label={t("key_112", chat.title)} className="chat-delete" icon={<Icon icon={Trash2} size="sm" />} variant="ghost" size="sm" onClick={() => setDeleting(chat)} />} />
        ))}
      </SideNavSection>
      <Connect isOpen={connecting} onOpenChange={setConnecting} />
      <AlertDialog isOpen={!!deleting} onOpenChange={() => setDeleting(null)} title={t("key_113")} description={t("key_114", deleting?.title)}
        actionLabel={t("key_115")} cancelLabel={t("key_116")} onAction={() => { deleteChat(deleting.id); setDeleting(null); }} />
    </SideNav>
  );
}

const SHOWN = 10;  // requests; the older ones of a long conversation took a third of the window's memory
function Conversation() {
  const t = useT();
  const turns = useApp((s) => s.turns), generating = useApp((s) => s.generating), chatId = useApp((s) => s.chatId);
  const [more, setMore] = useState(0);
  useEffect(() => setMore(0), [chatId]);
  const hidden = Math.max(0, turns.length - SHOWN - more);
  return (
    <ChatLayout density="spacious" composer={<Composer />} emptyState={<Welcome />} scrollButton={turns.length ? undefined : null} className={turns.length ? "" : "petals"}>
      {turns.length > 0 && (
        <ChatMessageList isStreaming={generating} align="top" gap={6}>
          {hidden > 0 && <Button label={t("key_117", hidden)} variant="ghost" size="sm" className="earlier" onClick={() => setMore(more + SHOWN)} />}
          {turns.slice(hidden).map((turn) => <Turn key={turn.id} turn={turn} isLast={turn === turns.at(-1)} />)}
        </ChatMessageList>
      )}
    </ChatLayout>
  );
}

function App() {
  const t = useT();
  const theme = useApp((s) => s.theme);
  const lang = useApp((s) => s.lang);
  useEffect(() => {  // the title bar of the window
    api.caption(...(theme === "dark" ? ["#17121b", "#f6ebef"] : ["#fdecf0", "#33252a"]));
  }, [theme]);
  useEffect(() => {
    api.title(t("key_096"), t("key_007"));
  }, [lang]);
  return (
    <InternationalizationProvider locale={lang === "ja" ? "ja-JP" : "en-US"} messages={lang === "ja" ? { "ja-JP": ja } : undefined}>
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
