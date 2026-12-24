// The message field, with files, folder, mode, context size and the other settings.
import { useRef } from "react";
import { Button } from "@astryxdesign/core/Button";
import { ChatComposer, ChatComposerDrawer, ChatComposerInput, ChatSendButton } from "@astryxdesign/core/Chat";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Popover } from "@astryxdesign/core/Popover";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Slider } from "@astryxdesign/core/Slider";
import { Text } from "@astryxdesign/core/Text";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Token } from "@astryxdesign/core/Token";
import { FileText, Folder, Globe, Plus, SlidersHorizontal, X } from "lucide-react";
import { modelView, sendMessage, stop } from "./agent.js";
import { attach, detach, pickFolder, useFolder } from "./chats.js";
import { AUTOMATIC, LARGE, budgetOf, release, tokensIn, tokensOf, wakeEarly } from "./model.js";
import { app, set, setting, useApp } from "./store.js";

const MODES = [
  { value: "ask", label: "確認しながら", description: "ファイルを変える前に、毎回たずねます" },
  { value: "auto", label: "自動モード", description: "たずねずに、終わるまで進めます。変更前のファイルは backup に残ります" },
];
const EFFORTS = [["none", "なし"], ["low", "低"], ["medium", "中"], ["high", "高"], ["xhigh", "最高"]].map(([value, label]) => ({ value, label: `思考: ${label}` }));

function ContextSettings() {
  const { sizes } = useApp((s) => s.config), size = useApp((s) => s.context), awake = useApp((s) => s.awake), loaded = useApp((s) => s.loadedSize);
  const generating = useApp((s) => s.generating), draft = useApp((s) => s.draft), attached = useApp((s) => s.attached);
  useApp((s) => s.turns);  // draws again when the conversation has grown
  const names = ["", ...Object.keys(sizes)], limit = sizes[size || LARGE].tokens;
  const used = Math.round(tokensOf(modelView()) + attached.reduce((n, f) => n + tokensIn(f.text), 0) + tokensIn(draft));
  const memory = (name, before, after) => sizes[name].gpu ? `${before}約${sizes[name].gpu}GB${after}` : "";
  return (
    <VStack gap={4}>
      <Slider label="文脈の長さ" value={names.indexOf(size)} min={0} max={names.length - 1} valueDisplay="none"
        formatValue={(i) => names[i] || "自動"} marks={names.map((name, value) => ({ value, label: name || "自動" }))} onChange={(i) => setting("context", names[i])} />
      <Text type="supporting" color="secondary">
        {size ? `${memory(size, "GPUメモリ ", "。")}${sizes[size].peak ? `長い文章を読む間は最大約${sizes[size].peak}GB。` : ""}日本語でおよそ${Math.round(budgetOf(size) / 10000)}万文字まで扱えます。`
          : `会話の長さに合わせて、${AUTOMATIC[0]}${memory(AUTOMATIC[0], "（", "）")}から${LARGE}${memory(LARGE, "（", "）")}まで自動で広げます（おすすめ）。`}
        {awake && size && size !== loaded ? "次の送信で読み込み直します（約30秒）。" : ""}
      </Text>
      <ProgressBar label="この会話" value={Math.min(used, limit)} max={limit} hasValueLabel formatValueLabel={() => `約${used.toLocaleString()} / ${limit.toLocaleString()} トークン`} />
      <Text type="supporting" color="secondary">長くなると、自動で要約して続けます。</Text>
      <Button label="GPUメモリを今すぐ空ける" isDisabled={!awake || generating} onClick={release} width="100%" />
    </VStack>
  );
}

function MoreSettings() {
  const loops = useApp((s) => s.loops), temperature = useApp((s) => s.temperature);
  return (
    <VStack gap={4}>
      {[["loops", loops, "回答を見直す回数（ループ）", "2回以上にすると、間違いのある箇所だけを直します。", ["1", "2", "3", "4"]],
        ["temperature", temperature, "回答のゆらぎ（温度）", "0.0 はいつも同じ答え、0.8 は表現が豊かになります。", ["0.0", "0.6", "0.8"]]].map(([key, value, label, help, options]) => (
        <VStack gap={1.5} key={key}>
          <Text type="label">{label}</Text>
          <SegmentedControl label={label} value={value} onChange={(v) => setting(key, v)} layout="fill" size="sm">
            {options.map((o) => <SegmentedControlItem key={o} value={o} label={o} />)}
          </SegmentedControl>
          <Text type="supporting" color="secondary">{help}</Text>
        </VStack>
      ))}
    </VStack>
  );
}

export function Composer() {
  const draft = useApp((s) => s.draft), attached = useApp((s) => s.attached), generating = useApp((s) => s.generating), problem = useApp((s) => s.problem);
  const folder = useApp((s) => s.folder), mode = useApp((s) => s.mode), effort = useApp((s) => s.effort), web = useApp((s) => s.web) === "on", context = useApp((s) => s.context);
  const fileInput = useRef(null);
  const submit = () => {
    const text = app.draft;
    if (app.generating) queueMicrotask(() => set({ draft: text }));  // the field empties itself; keep what was typed ahead
    else sendMessage(text);
  };
  return (
    <ChatComposer value={draft} onChange={(value) => { set({ draft: value }); if (value) wakeEarly(); }} onSubmit={submit} onStop={stop} isStopShown={generating}
      placeholder={folder ? "作業を頼む、または質問する" : "メッセージを送る"} input={<ChatComposerInput label="メッセージ" onFiles={attach} maxRows={12} />}
      status={problem ? { type: "error", message: problem } : undefined}
      drawer={attached.length > 0 && (
        <ChatComposerDrawer count={attached.length} label="ファイル">
          {attached.map((file, i) => <Token key={i} label={`${file.name}（約${Math.ceil(tokensIn(file.text)).toLocaleString()}トークン）`} icon={<Icon icon={FileText} size="sm" />} onRemove={() => detach(file)} />)}
        </ChatComposerDrawer>
      )}
      footerActions={
        <>
          <input type="file" ref={fileInput} multiple hidden onChange={(e) => { attach([...e.target.files]); e.target.value = ""; }} />
          <IconButton label="ファイルを添付" tooltip="テキストファイルを添付（ドラッグ＆ドロップもできます）" icon={<Icon icon={Plus} />} variant="ghost" onClick={() => fileInput.current.click()} />
          <Button id="folderBtn" label={folder ? folder.split(/[\\/]/).filter(Boolean).pop() : "フォルダを選ぶ"} tooltip={folder || "AIが読み書きできるフォルダを選ぶ"} icon={<Icon icon={Folder} />}
            variant={folder ? "secondary" : "ghost"} isDisabled={generating} onClick={pickFolder} />
          {folder && <IconButton label="フォルダの使用をやめる" tooltip="フォルダの使用をやめる" icon={<Icon icon={X} size="sm" />} variant="ghost" isDisabled={generating} onClick={() => useFolder("")} />}
          {folder && <Selector label="ファイルを変更するときの動き" isLabelHidden variant="ghost" options={MODES} value={mode} onChange={(v) => setting("mode", v)} />}
          <ToggleButton label="Web" tooltip="Webで検索し、ページを読むことを許可する" icon={<Icon icon={Globe} />} isPressed={web} onPressedChange={(on) => setting("web", on ? "on" : "off")}>Web</ToggleButton>
        </>
      }
      sendActions={
        <>
          <Selector label="思考の深さ" isLabelHidden variant="ghost" options={EFFORTS} value={effort} onChange={(v) => setting("effort", v)} />
          <Popover label="文脈の長さ" content={<ContextSettings />} width={360} placement="above" alignment="end">
            <Button id="ctxBtn" label={`文脈: ${context || "自動"}`} variant="ghost" />
          </Popover>
          <Popover label="詳しい設定" content={<MoreSettings />} width={320} placement="above" alignment="end">
            <IconButton label="詳しい設定" icon={<Icon icon={SlidersHorizontal} />} variant="ghost" />
          </Popover>
        </>
      }
      sendButton={<ChatSendButton isDisabled={!draft.trim() && !attached.length} onSend={submit} />}
    />
  );
}
