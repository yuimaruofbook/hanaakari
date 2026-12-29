//! What the page can ask for: saved chats, tools for the model, and loading and unloading it.
use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{LazyLock, Mutex};
use std::thread::sleep;
use std::time::Duration;

use regex::Regex;
use serde_json::{Map, Value, json};

use crate::browser::{self, Browser};
use crate::files::{self, Folder};
use crate::{desktop, loops};

/// Context sizes the user can pick: name, tokens, and GPU memory in GB, measured on an RTX 5060 Ti during a chat and
/// while reading a text that fills the context.
const SIZES: [(&str, u32, f64, f64); 5] =
    [("16K", 16384, 6.7, 7.2), ("32K", 32768, 6.8, 7.5), ("64K", 65536, 7.1, 8.3), ("96K", 98304, 7.3, 9.3), ("131K", 131072, 7.6, 9.5)];
/// The files the engine loads: https://huggingface.co/FermionResearch/Neutrino-2 and Neutrino-2-Draft
const WEIGHTS: &[&str] = if cfg!(target_os = "macos") { &["neutrino-2-mac.weights", "neutrino-2-draft-mac-v4.weights"] } else { &["neutrino-2-server.weights"] };

/// How the page puts attached files into a message.
static ATTACHED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?s)<attached_file name="([^"]*)">\n.*?\n</attached_file>\s*"#).unwrap());

pub struct Api {
    root: PathBuf,
    user_dir: PathBuf,
    port: u16,
    folder: Mutex<Option<Folder>>,
    draft: Mutex<Option<String>>,  // the text of a write_file call that came without a file name
    history: Mutex<()>,            // Windows cannot replace a file while another thread reads it
    browser: Browser,
    model: Mutex<Option<(Child, String)>>,  // the engine's process and its context size
}

impl Api {
    pub fn new(root: PathBuf, user_dir: PathBuf, port: u16) -> Self {
        let installed = root.join("bin").join(if cfg!(windows) { "obscura.exe" } else { "obscura" });
        let browser = Browser::new(if installed.exists() { installed } else { "obscura".into() });  // or one on the PATH
        Api { root, user_dir, port, browser, folder: Mutex::default(), draft: Mutex::default(), history: Mutex::default(), model: Mutex::default() }
    }

    /// Exists while the window is minimized; tells the engine to wait less before it unloads the model.
    pub fn minimized(&self) -> PathBuf {
        self.root.join("studio").join("minimized")
    }
    /// What lean-ctx notes about the files it saw. Deleted at every start.
    pub fn notes(&self) -> PathBuf {
        self.root.join("studio").join("lean-ctx")
    }
    fn python(&self) -> PathBuf {
        self.root.join(".venv").join(if cfg!(windows) { "Scripts/python.exe" } else { "bin/python" })
    }

    pub fn call(&self, name: &str, args: &[Value]) -> Result<Value, String> {
        let text = |i: usize| args.get(i).and_then(Value::as_str).unwrap_or("");
        let number = |i: usize| args.get(i).and_then(Value::as_u64).unwrap_or(1);
        let none = Map::new();
        let object = |i: usize| args.get(i).and_then(Value::as_object).unwrap_or(&none);
        Ok(match name {
            "config" => self.config(),
            "instructions" => self.instructions()?.into(),
            "chat_context" => self.chat_context(args.first() == Some(&Value::Bool(true)))?,
            "set_folder" => self.set_folder(text(0)).into(),
            "run_tool" => self.run_tool(text(0), object(1)).into(),
            "preview_change" => self.preview_change(text(0), object(1)),
            "check_change" => self.folder.lock().unwrap().as_ref().map_or(json!({"error": "", "scripts": []}), |f| f.check(object(0))),
            "close_browser" => { self.browser.close(); Value::Null }
            "loop_condition" => loops::condition(text(0), number(1), number(2)).into(),
            "loop_update" => json!(loops::update(text(0), text(1), number(2), number(3))),
            "wake" => { self.wake(text(0))?; Value::Null }
            "release" => { self.release(); Value::Null }
            "list_prompts" => self.list_prompts(),
            "list_chats" => self.list_chats(),
            "load_chat" => {
                let _reading = self.history.lock().unwrap();
                let saved = fs::read_to_string(self.chat_path(text(0))?).map_err(|e| e.to_string())?;
                serde_json::from_str(&saved).map_err(|e| e.to_string())?
            }
            "save_chat" => { self.save_chat(text(0), &args[1])?; Value::Null }
            "delete_chat" => {
                let _writing = self.history.lock().unwrap();
                let path = self.chat_path(text(0))?;
                if path.exists() { fs::remove_file(path).map_err(|e| e.to_string())?; }
                Value::Null
            }
            _ => return Err(format!("unknown call {name}")),
        })
    }

    fn config(&self) -> Value {
        let sizes: Vec<_> = SIZES.iter().map(|&(name, tokens, gpu, peak)| {
            if cfg!(target_os = "macos") { json!({"name": name, "tokens": tokens}) }  // not measured there
            else { json!({"name": name, "tokens": tokens, "gpu": gpu, "peak": peak}) }
        }).collect();
        let loading = if self.has_weights() { "モデルを読み込み中です（約30秒）" } else { "モデル（約4.8GB）をダウンロード中です。時間がかかります" };
        json!({"port": self.port, "sizes": sizes, "loading": loading})
    }

    /// Read every time, so edits apply to the next message.
    fn instructions(&self) -> Result<String, String> {
        fs::read_to_string(self.root.join("AGENTS.md")).map_err(|e| format!("AGENTS.md: {e}"))
    }

    fn chat_context(&self, web: bool) -> Result<Value, String> {
        let (mut parts, mut tools) = (vec![self.instructions()?], Vec::new());
        if web {
            parts.push(browser::RULES.into());
            tools.extend(browser::tools());
        }
        if let Some(folder) = self.folder.lock().unwrap().as_ref() {
            parts.push(files::rules(&folder.root));
            tools.extend(files::tools());
        }
        parts.push(format!("Today is {}.", chrono::Local::now().format("%Y-%m-%d")));
        Ok(json!({"system": parts.join("\n\n"), "tools": tools}))
    }

    /* ---- Files and web ---- */
    /// Use this folder from now on. Returns its path, or "" for none (also when it no longer exists).
    pub fn set_folder(&self, path: &str) -> String {
        let found = if path.is_empty() { None } else { Path::new(path).canonicalize().ok().filter(|p| p.is_dir()) };
        let shown = found.as_deref().map(files::plain).unwrap_or_default();
        *self.folder.lock().unwrap() = found.map(|root| Folder {
            root, backup: self.root.join("backup"), python: self.python(), notes: self.notes(),
            lean_ctx: self.root.join("bin").join(if cfg!(windows) { "lean-ctx.exe" } else { "lean-ctx" }),
        });
        shown
    }

    fn with_draft(&self, name: &str, args: &Map<String, Value>) -> Map<String, Value> {
        let mut args = files::named(args);
        if name == "write_file" && !args.contains_key("text") && let Some(draft) = self.draft.lock().unwrap().clone() {
            args.insert("text".into(), draft.into());
        }
        args
    }

    fn run_tool(&self, name: &str, args: &Map<String, Value>) -> String {
        if !files::NAMES.contains(&name) {
            return self.browser.run(name, args);
        }
        let folder = self.folder.lock().unwrap();
        let Some(folder) = folder.as_ref() else { return "Error: no working folder is selected".into() };
        let result = folder.run(name, &self.with_draft(name, args));
        if result.starts_with("Saved") {
            *self.draft.lock().unwrap() = None;
        }
        result
    }

    fn preview_change(&self, name: &str, args: &Map<String, Value>) -> Value {
        let folder = self.folder.lock().unwrap();
        let Some(folder) = folder.as_ref() else { return json!({"error": "Error: no working folder is selected"}) };
        let args = self.with_draft(name, args);
        if name == "write_file" && !args.contains_key("file") && let Some(text) = args.get("text").and_then(Value::as_str) {
            *self.draft.lock().unwrap() = Some(text.into());
            return json!({"error": "Error: missing argument 'file'. The text is kept, do not write it again: \
                call write_file with only the file name."});
        }
        folder.preview(name, &args)
    }

    /* ---- The model ---- */
    fn has_weights(&self) -> bool {
        WEIGHTS.iter().all(|name| self.root.join("models").join(name).exists())
    }

    /// Load the model with this context size if needed and wait until it answers.
    fn wake(&self, size: &str) -> Result<(), String> {
        let tokens = SIZES.iter().find(|s| s.0 == size).ok_or("unknown size")?.1;
        let mut model = self.model.lock().unwrap();
        let running = model.as_mut().is_some_and(|(process, _)| matches!(process.try_wait(), Ok(None)));
        if running && model.as_ref().is_some_and(|(_, loaded)| loaded != size) {
            self.stop_engine(&mut model);
        }
        if !running || model.is_none() {
            *model = Some((self.start_engine(tokens)?, size.into()));
        }
        let process = &mut model.as_mut().unwrap().0;
        while matches!(process.try_wait(), Ok(None)) {
            if self.answers() {
                return Ok(());
            }
            sleep(Duration::from_millis(500));
        }
        let log = String::from_utf8_lossy(&fs::read(self.log()).unwrap_or_default()).into_owned();
        let lines: Vec<_> = log.lines().collect();
        Err(format!("モデルを読み込めませんでした。GPUを使っている他のソフトを終了して、もう一度送信してください。\n{}", lines[lines.len().saturating_sub(8)..].join("\n")))
    }

    fn log(&self) -> PathBuf {
        self.root.join("studio").join("app-server.log")
    }

    fn start_engine(&self, tokens: u32) -> Result<Child, String> {
        let log = File::create(self.log()).map_err(|e| e.to_string())?;
        let mut command = Command::new(self.python());
        command.arg("-u").arg(self.root.join("engine.py")).args([std::process::id().to_string(), self.port.to_string(), tokens.to_string()])
            .current_dir(&self.root).env("PYTHONUTF8", "1").env("FERMION_HOME", &self.root)
            .env("CUBLAS_WORKSPACE_CONFIG", ":16:8")  // its smallest buffer: 50 to 90 MB less on the GPU, same speed
            .env("MIMALLOC_PURGE_DELAY", "0")  // return freed main memory at once: 0.9 GB less after loading
            // Loading: more threads are not faster, and by default they wait in busy loops. Three times the work for nothing.
            .env("OMP_NUM_THREADS", "2").env("OMP_WAIT_POLICY", "PASSIVE")
            .stdin(Stdio::null()).stderr(log.try_clone().map_err(|e| e.to_string())?).stdout(log);
        if self.has_weights() {
            command.env("HF_HUB_OFFLINE", "1");  // nothing left to fetch; without weights the engine downloads and verifies them
        }
        desktop::quiet(&mut command).spawn()
            .map_err(|e| format!("モデルのエンジンを起動できませんでした。インストーラーをもう一度実行してください。\n{e}"))
    }

    fn connect(&self) -> Option<TcpStream> {
        TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], self.port)), Duration::from_millis(500)).ok()
    }
    fn answers(&self) -> bool {
        let Some(mut stream) = self.connect() else { return false };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let mut start = [0; 12];
        stream.write_all(b"GET /api/status HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n").is_ok() && stream.read_exact(&mut start).is_ok() && start.ends_with(b"200")
    }

    /// Returns once the port is closed: a dying engine must not be mistaken for the next one.
    fn stop_engine(&self, model: &mut Option<(Child, String)>) {
        if let Some((mut process, _)) = model.take() {
            let _ = process.kill();
            let _ = process.wait();
            while self.connect().is_some() {
                sleep(Duration::from_millis(100));
            }
        }
    }
    pub fn release(&self) {
        self.stop_engine(&mut self.model.lock().unwrap());
    }
    /// The window is closed. While the model is still loading, the engine notices that by itself.
    pub fn quit(&self) {
        self.browser.close();
        if let Ok(mut model) = self.model.try_lock() && let Some((process, _)) = model.as_mut() {
            let _ = process.kill();
        }
    }

    /* ---- Reusable prompts ---- */
    fn list_prompts(&self) -> Value {
        let mut prompts: Vec<_> = fs::read_dir(self.user_dir.join("prompts")).into_iter().flatten().flatten().filter_map(|entry| {
            let path = entry.path();
            if !path.is_file() { return None; }
            let name = path.file_stem()?.to_str()?.to_string();
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
            if ext != "md" && ext != "txt" { return None; }
            let content = fs::read_to_string(&path).ok()?;
            Some((name.clone(), json!({"name": name, "content": content})))
        }).collect();
        prompts.sort_by(|a, b| a.0.cmp(&b.0));
        prompts.into_iter().map(|(_, p)| p).collect()
    }

    /* ---- Saved chats ---- */
    fn chat_path(&self, id: &str) -> Result<PathBuf, String> {
        let valid = (1..=40).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase());
        if valid { Ok(self.user_dir.join("history").join(format!("{id}.json"))) } else { Err("bad chat id".into()) }
    }

    /// The newest first. A damaged file must not hide the other chats.
    // shortcut: reads every chat to get its title, add an index if thousands of chats make this slow
    fn list_chats(&self) -> Value {
        let _reading = self.history.lock().unwrap();
        let mut chats: Vec<_> = fs::read_dir(self.user_dir.join("history")).into_iter().flatten().flatten().filter_map(|entry| {
            let path = entry.path();
            let id = path.file_name()?.to_str()?.strip_suffix(".json")?.to_string();
            let saved: Value = serde_json::from_str(&fs::read_to_string(&path).ok()?).ok()?;
            let first = saved.get(0)?.get("content")?.as_str()?;
            let title = ATTACHED.replace_all(first, "").split_whitespace().collect::<Vec<_>>().join(" ");
            let names = || ATTACHED.captures_iter(first).map(|c| c[1].to_string()).collect::<Vec<_>>().join(", ");
            let title: String = if title.is_empty() { names() } else { title }.chars().take(60).collect();
            Some((entry.metadata().ok()?.modified().ok()?, json!({"id": id, "title": title})))
        }).collect();
        chats.sort_by(|a, b| b.0.cmp(&a.0));
        chats.into_iter().map(|(_, chat)| chat).collect()
    }

    fn save_chat(&self, id: &str, messages: &Value) -> Result<(), String> {
        let path = self.chat_path(id)?;
        let _writing = self.history.lock().unwrap();
        let temporary = path.with_extension("tmp");
        fs::create_dir_all(path.parent().unwrap()).and_then(|()| fs::write(&temporary, messages.to_string())).map_err(|e| e.to_string())?;
        let mut result = Ok(());
        for wait in [0, 100, 300, 1000] {  // a virus scanner or cloud sync may hold the file for a moment
            sleep(Duration::from_millis(wait));
            result = fs::rename(&temporary, &path);  // a crash while writing must not damage the saved chat
            if result.is_ok() {
                break;
            }
        }
        result.map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn api(name: &str) -> Api {
        let root = std::env::temp_dir().join(format!("hanaakari-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for folder in ["work", "studio"] { fs::create_dir_all(root.join(folder)).unwrap(); }
        fs::write(root.join("AGENTS.md"), "Rules").unwrap();
        Api::new(root.clone(), root, 1)
    }

    #[test]
    fn saves_and_lists_chats() {
        let api = api("chats");
        let list = || api.call("list_chats", &[]).unwrap();
        let save = |id: &str, chat: &Value| api.call("save_chat", &[json!(id), chat.clone()]);
        assert_eq!(list(), json!([]));
        let chat = json!([{"role": "user", "content": "こんにちは\n元気?"}, {"role": "assistant", "content": "はい"}]);
        save("abc1", &chat).unwrap();
        fs::write(api.user_dir.join("history/broken.json"), "{").unwrap();
        assert_eq!(api.call("load_chat", &[json!("abc1")]).unwrap(), chat);
        let file = "<attached_file name=\"a b.txt\">\nx\n</attached_file>\n\n";
        let title = |content: &str| {
            save("abc2", &json!([{"role": "user", "content": content}])).unwrap();
            list().as_array().unwrap().iter().find(|c| c["id"] == "abc2").unwrap()["title"].clone()
        };
        assert_eq!(title(&format!("{file}要約して")), "要約して");
        assert_eq!(title(file), "a b.txt");
        api.call("delete_chat", &[json!("abc2")]).unwrap();
        assert_eq!(list(), json!([{"id": "abc1", "title": "こんにちは 元気?"}]));
        for bad in ["../app", "a/b", "", "a.b", "A"] {
            assert!(save(bad, &chat).is_err(), "{bad}");
        }
        std::thread::scope(|scope| {  // saving and reading at the same time, as the page does
            scope.spawn(|| for _ in 0..60 { save("abc1", &chat).unwrap(); });
            scope.spawn(|| for _ in 0..60 { api.call("load_chat", &[json!("abc1")]).unwrap(); });
            for _ in 0..60 { assert_eq!(list().as_array().unwrap().len(), 1); }
        });
        fs::remove_dir_all(&api.root).unwrap();
    }

    #[test]
    fn lists_prompts() {
        let api = api("prompts");
        assert_eq!(api.call("list_prompts", &[]).unwrap(), json!([]));
        fs::create_dir_all(api.user_dir.join("prompts")).unwrap();
        fs::write(api.user_dir.join("prompts/summarize.md"), "要約してください").unwrap();
        fs::write(api.user_dir.join("prompts/translate.txt"), "Translate this").unwrap();
        fs::write(api.user_dir.join("prompts/ignored.json"), "{}").unwrap();
        assert_eq!(
            api.call("list_prompts", &[]).unwrap(),
            json!([
                {"name": "summarize", "content": "要約してください"},
                {"name": "translate", "content": "Translate this"}
            ])
        );
        fs::remove_dir_all(&api.root).unwrap();
    }

    #[test]
    fn keeps_a_text_that_came_without_a_file_name() {
        let api = api("draft");
        let call = |name: &str, args: Value| api.call(name, &[json!("write_file"), args]).unwrap();
        assert_eq!(call("run_tool", json!({})), "Error: no working folder is selected");
        assert_eq!(api.set_folder("Z:/does/not/exist"), "");
        assert_ne!(api.set_folder(api.root.join("work").to_str().unwrap()), "");
        let context = api.call("chat_context", &[json!(true)]).unwrap();
        assert_eq!(context["tools"].as_array().unwrap().len(), 9);
        assert!(!context["system"].as_str().unwrap().contains(r"\\?\"));
        assert!(call("preview_change", json!({"text": "long text"}))["error"].as_str().unwrap().contains("kept"));
        assert_eq!(call("preview_change", json!({"file": "kept.txt"}))["title"], "新規作成: kept.txt");
        assert_eq!(call("run_tool", json!({"file": "kept.txt"})), "Saved kept.txt");
        assert_eq!(fs::read_to_string(api.root.join("work/kept.txt")).unwrap(), "long text");
        assert!(call("preview_change", json!({"file": "other.txt"}))["error"].as_str().unwrap().contains("missing"));  // used only once
        assert!(api.call("wake", &[json!("16K")]).unwrap_err().contains("インストーラー"));
        fs::remove_dir_all(&api.root).unwrap();
    }
}
