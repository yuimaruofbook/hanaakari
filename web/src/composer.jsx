// The message field, with files, folder, mode, context size and the other settings.
import { useEffect, useMemo, useRef } from "react";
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
import { createStaticSource } from "@astryxdesign/core/Typeahead";
import { FileText, Folder, Globe, Plus, SlidersHorizontal, X } from "lucide-react";
import { modelView, sendMessage, stop } from "./agent.js";
import { attach, detach, pickFolder, refreshPrompts, useFolder } from "./chats.js";
import { useT } from "./i18n.js";
import { AUTOMATIC, LARGE, budgetOf, release, tokensIn, tokensOf, wakeEarly } from "./model.js";
import { app, set, setting, useApp } from "./store.js";

function selectPlaceholder(text) {
  const match = text.match(/\{\{[^}]+\}\}/);
  if (!match) return;
  requestAnimationFrame(() => {
    const el = document.querySelector("[contenteditable=true]");
    if (!el) return;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const idx = node.nodeValue.indexOf(match[0]);
      if (idx !== -1) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + match[0].length);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        break;
      }
    }
  });
}

function ContextSettings() {
  const t = useT();
  const { sizes } = useApp((s) => s.config), size = useApp((s) => s.context), awake = useApp((s) => s.awake), loaded = useApp((s) => s.loadedSize);
  const generating = useApp((s) => s.generating), draft = useApp((s) => s.draft), attached = useApp((s) => s.attached);
  useApp((s) => s.turns);  // draws again when the conversation has grown
  const names = ["", ...Object.keys(sizes)], limit = sizes[size || LARGE].tokens;
  const used = Math.round(tokensOf(modelView()) + attached.reduce((n, f) => n + tokensIn(f.text), 0) + tokensIn(draft));
  const memory = (name, before, after) => t("key_053", before, sizes[name].gpu, after);
  return (
    <VStack gap={4}>
      <Slider label={t("key_054")} value={names.indexOf(size)} min={0} max={names.length - 1} valueDisplay="none"
        formatValue={(i) => names[i] || t("key_055")} marks={names.map((name, value) => ({ value, label: name || t("key_055") }))} onChange={(i) => setting("context", names[i])} />
      <Text type="supporting" color="secondary">
        {size
          ? t("key_056", memory(size, "GPU memory ", ". "), sizes[size].peak, budgetOf(size))
          : t("key_057", AUTOMATIC[0], memory(AUTOMATIC[0], " (", ")"), LARGE, memory(LARGE, " (", ")"))}
        {awake && size && size !== loaded ? t("key_060") : ""}
      </Text>
      <ProgressBar label={t("key_061")} value={Math.min(used, limit)} max={limit} hasValueLabel formatValueLabel={() => t("key_062", used, limit)} />
      <Text type="supporting" color="secondary">{t("key_063")}</Text>
      <Button label={t("key_064")} isDisabled={!awake || generating} onClick={release} width="100%" />
    </VStack>
  );
}

function MoreSettings() {
  const t = useT();
  const loops = useApp((s) => s.loops), temperature = useApp((s) => s.temperature);
  return (
    <VStack gap={4}>
      {[["loops", loops, t("key_065"), t("key_066"), ["1", "2", "3", "4"]],
        ["temperature", temperature, t("key_067"), t("key_068"), ["0.0", "0.6", "0.8"]]].map(([key, value, label, help, options]) => (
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
  const t = useT();
  const draft = useApp((s) => s.draft), attached = useApp((s) => s.attached), generating = useApp((s) => s.generating), problem = useApp((s) => s.problem);
  const folder = useApp((s) => s.folder), mode = useApp((s) => s.mode), effort = useApp((s) => s.effort), web = useApp((s) => s.web) === "on", context = useApp((s) => s.context);
  const prompts = useApp((s) => s.prompts);
  const fileInput = useRef(null);

  useEffect(() => { refreshPrompts(); }, []);

  const triggers = useMemo(() => [{
    character: "/",
    debounceMs: 0,
    searchSource: createStaticSource(
      prompts.map((p) => ({ id: p.name, label: `/${p.name}`, content: p.content }))
    ),
    onSelect: (item) => {
      selectPlaceholder(item.content);
      return item.content;
    },
  }], [prompts]);

  const MODES = [
    { value: "ask", label: t("key_043"), description: t("key_044") },
    { value: "auto", label: t("key_045"), description: t("key_046") },
  ];
  const EFFORTS = [
    ["none", "key_047"],
    ["low", "key_048"],
    ["medium", "key_049"],
    ["high", "key_050"],
    ["xhigh", "key_051"],
  ].map(([value, key]) => ({ value, label: t("key_052", t(key)) }));

  const submit = () => {
    const text = app.draft;
    if (app.generating) queueMicrotask(() => set({ draft: text }));  // the field empties itself; keep what was typed ahead
    else sendMessage(text);
  };
  return (
    <ChatComposer value={draft} onChange={(value) => { if (value.includes("/")) refreshPrompts(); set({ draft: value }); if (value) wakeEarly(); }} onSubmit={submit} onStop={stop} isStopShown={generating}
      placeholder={folder ? t("key_069") : t("key_070")} input={<ChatComposerInput label={t("key_071")} onFiles={attach} maxRows={12} triggers={triggers} />}
      status={problem ? { type: "error", message: problem } : undefined}
      drawer={attached.length > 0 && (
        <ChatComposerDrawer count={attached.length} label={t("key_072")}>
          {attached.map((file, i) => <Token key={i} label={t("key_073", file.name, tokensIn(file.text))} icon={<Icon icon={FileText} size="sm" />} onRemove={() => detach(file)} />)}
        </ChatComposerDrawer>
      )}
      footerActions={
        <>
          <input type="file" ref={fileInput} multiple hidden onChange={(e) => { attach([...e.target.files]); e.target.value = ""; }} />
          <IconButton label={t("key_074")} tooltip={t("key_075")} icon={<Icon icon={Plus} />} variant="ghost" onClick={() => fileInput.current.click()} />
          <Button id="folderBtn" label={folder ? folder.split(/[\/]/).filter(Boolean).pop() : t("key_076")} tooltip={folder || t("key_077")} icon={<Icon icon={Folder} />}
            variant={folder ? "secondary" : "ghost"} isDisabled={generating} onClick={pickFolder} />
          {folder && <IconButton label={t("key_078")} tooltip={t("key_078")} icon={<Icon icon={X} size="sm" />} variant="ghost" isDisabled={generating} onClick={() => useFolder("")} />}
          {folder && <Selector label={t("key_079")} isLabelHidden variant="ghost" options={MODES} value={mode} onChange={(v) => setting("mode", v)} />}
          <ToggleButton label="Web" tooltip={t("key_080")} icon={<Icon icon={Globe} />} isPressed={web} onPressedChange={(on) => setting("web", on ? "on" : "off")}>Web</ToggleButton>
        </>
      }
      sendActions={
        <>
          <Selector label={t("key_081")} isLabelHidden variant="ghost" options={EFFORTS} value={effort} onChange={(v) => setting("effort", v)} />
          <Popover label={t("key_054")} content={<ContextSettings />} width={360} placement="above" alignment="end">
            <Button id="ctxBtn" label={t("key_082", context)} variant="ghost" />
          </Popover>
          <Popover label={t("key_083")} content={<MoreSettings />} width={320} placement="above" alignment="end">
            <IconButton label={t("key_083")} icon={<Icon icon={SlidersHorizontal} />} variant="ghost" />
          </Popover>
        </>
      }
      sendButton={<ChatSendButton isDisabled={!draft.trim() && !attached.length} onSend={submit} />}
    />
  );
}
