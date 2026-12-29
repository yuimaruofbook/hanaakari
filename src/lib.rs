//! Hanaakari: a window with saved chats around the Neutrino-2 model, which is loaded on demand and unloaded when idle.
mod api;
mod browser;
mod desktop;
mod files;
mod loops;

use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::exit;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::window::{Icon, WindowBuilder};
use wry::{NewWindowResponse, WebContext, WebViewBuilder};

use api::Api;

/// The page, built from web/.
const PAGE: [(&str, &str, &[u8]); 3] = [
    ("/ui.html", "text/html; charset=utf-8", include_bytes!("../page/ui.html")),
    ("/ui.js", "text/javascript; charset=utf-8", include_bytes!("../page/ui.js")),
    ("/ui.css", "text/css; charset=utf-8", include_bytes!("../page/ui.css")),
];

/// A call from the page, by its number, that only the thread of the window can answer; or an answer for the page.
enum Call {
    Answer(Value, Result<Value, String>),
    PickFolder(Value),
    Caption(String, String),
    Title(String, String),
    Test(Value, String, Value),
}

/// The free port to use: the preferred one, or any other.
fn listen(preferred: u16) -> TcpListener {
    TcpListener::bind(("127.0.0.1", preferred)).or_else(|_| TcpListener::bind(("127.0.0.1", 0))).expect("no free local port")
}

fn serve(mut stream: TcpStream) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    let (mut request, mut part) = (Vec::new(), [0; 2048]);
    while !request.windows(4).any(|end| end == b"\r\n\r\n") && request.len() < 65536 {
        let length = stream.read(&mut part)?;
        if length == 0 { break; }
        request.extend(&part[..length]);
    }
    let request = String::from_utf8_lossy(&request);
    let path = request.split([' ', '?']).nth(1).unwrap_or("");
    let Some((_, kind, body)) = PAGE.iter().find(|file| file.0 == path) else {
        return stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    };
    // The policy: nothing the model writes can load or send anything over the network. new Function parses its scripts.
    write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\
        Content-Security-Policy: default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src data:; \
        font-src data:; connect-src http://127.0.0.1:*; form-action 'none'; base-uri 'none'\r\n\r\n", body.len())?;
    stream.write_all(body)
}

/// User-facing folder (`~/Documents/Hanaakari`) for saved chats and reusable prompts.
fn user_folder(root: &Path, testing: bool) -> PathBuf {
    if testing {
        return root.to_path_buf();
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    let dir = home.map(|h| h.join("Documents").join("Hanaakari")).unwrap_or_else(|| root.to_path_buf());
    let _ = fs::create_dir_all(dir.join("prompts"));
    dir
}

/// Opens the window and stays there until it is closed. `test` is a script for the page that reports through `test_done`.
pub fn run(root: PathBuf, test: Option<String>) -> ! {
    let state = root.join("studio");
    fs::create_dir_all(&state).expect("the app's folder cannot be written");
    let claim = File::create(state.join("app.lock")).unwrap();
    if claim.try_lock().is_err() {  // already running
        desktop::show_running();
        exit(0);
    }
    desktop::claim_taskbar_icon();

    let model_port = listen(if test.is_some() { 0 } else { 8000 }).local_addr().unwrap().port();
    let page = listen(if test.is_some() { 0 } else { 42001 });  // browser storage belongs to this port, so it stays the same
    let origin = format!("http://{}", page.local_addr().unwrap());
    thread::spawn(move || for stream in page.incoming().flatten() {
        thread::spawn(|| serve(stream));
    });

    let user_dir = user_folder(&root, test.is_some());
    let api = Arc::new(Api::new(root.clone(), user_dir, model_port));
    let _ = fs::remove_file(api.minimized());
    let _ = fs::remove_dir_all(api.notes());
    let event_loop = EventLoopBuilder::<Call>::with_user_event().build();
    let window = WindowBuilder::new().with_title(desktop::TITLE).with_inner_size(LogicalSize::new(1280, 850))
        .with_min_inner_size(LogicalSize::new(480, 420)).with_window_icon(icon(&root)).build(&event_loop).expect("no window");

    let (sender, api_calls, own, own_links, testing) = (event_loop.create_proxy(), api.clone(), origin.clone(), origin.clone(), test.is_some());
    let mut context = WebContext::new(Some(state.join("webview")));
    let builder = WebViewBuilder::new_with_web_context(&mut context).with_background_color((253, 236, 240, 255))
        .with_url(format!("{origin}/ui.html")).with_devtools(cfg!(debug_assertions))
        .with_navigation_handler(move |url| {
            let stays = url.starts_with(&format!("{own_links}/")) || url == "about:blank";
            if !stays { open_link(&url); }
            stays
        })
        .with_new_window_req_handler(|url, _| { open_link(&url); NewWindowResponse::Deny })
        .with_ipc_handler(move |request| {
            if !request.uri().to_string().starts_with(&own) { return; }
            let Ok(Value::Array(call)) = serde_json::from_str(request.body()) else { return };
            let [id, Value::String(name), Value::Array(args)] = &call[..] else { return };
            let (id, name, args) = (id.clone(), name.clone(), args.clone());
            let text = |i: usize| args.get(i).and_then(Value::as_str).unwrap_or("").to_string();
            let _ = match name.as_str() {
                "pick_folder" => sender.send_event(Call::PickFolder(id)),
                "caption" => sender.send_event(Call::Caption(text(0), text(1))),
                "title" => sender.send_event(Call::Title(text(0), text(1))),
                _ if testing && name.starts_with("test_") => sender.send_event(Call::Test(id, name, args.into_iter().next().unwrap_or_default())),
                _ => {
                    let (sender, api) = (sender.clone(), api_calls.clone());
                    thread::spawn(move || sender.send_event(Call::Answer(id, api.call(&name, &args))));
                    Ok(())
                }
            };
        });
    let builder = match test {
        Some(script) => builder.with_initialization_script(script),
        None => builder,
    };
    #[cfg(windows)]
    let builder = {
        use wry::WebViewBuilderExtWindows;
        // Drawn without the GPU: the model needs its memory, and it saves main memory too. Motion then costs much processor
        // time (gliding while an answer grows), so the page is told that the user wants less of it.
        builder.with_additional_browser_args("--disable-gpu --force-prefers-reduced-motion --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection")
    };
    #[cfg(target_os = "macos")]
    let (_menu, edit_submenu) = edit_menu();
    #[cfg(not(target_os = "linux"))]
    let webview = builder.build(&window).expect("no web view");
    #[cfg(target_os = "linux")]
    let webview = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        builder.build_gtk(window.default_vbox().unwrap()).expect("no web view")
    };

    event_loop.run(move |event, _, flow| {
        let _held = &claim;
        *flow = ControlFlow::Wait;
        let answer = |id: Value, result: Result<Value, String>| {
            let (error, value) = match result { Ok(value) => (Value::Null, value), Err(error) => (error.into(), Value::Null) };
            let _ = webview.evaluate_script(&format!("hana.answer({id}, {error}, {value})"));
        };
        match event {
            Event::UserEvent(Call::Answer(id, result)) => answer(id, result),
            Event::UserEvent(Call::PickFolder(id)) => {
                let chosen = rfd::FileDialog::new().set_parent(&window).pick_folder();
                answer(id, Ok(chosen.map(|path| api.set_folder(&path.to_string_lossy())).unwrap_or_default().into()));
            }
            Event::UserEvent(Call::Caption(background, text)) => desktop::color_caption(&window, &background, &text),
            Event::UserEvent(Call::Title(window_title, edit_label)) => {
                if !window_title.is_empty() {
                    window.set_title(&window_title);
                }
                #[cfg(target_os = "macos")]
                if !edit_label.is_empty() {
                    edit_submenu.set_text(&edit_label);
                }
            }
            Event::UserEvent(Call::Test(id, name, value)) => match name.as_str() {
                "test_minimize" => { window.set_minimized(value == true); answer(id, Ok(Value::Null)); }
                "test_minimized" => answer(id, Ok(json!(api.minimized().exists()))),
                _ => {
                    let problem = value.as_str().unwrap_or("");
                    println!("{}", if problem.is_empty() { "ok" } else { problem });
                    screenshot();
                    exit(i32::from(!problem.is_empty()));
                }
            },
            Event::WindowEvent { event: event @ (WindowEvent::Resized(_) | WindowEvent::Focused(_)), .. } => {
                let (now, flag) = (window.is_minimized(), api.minimized());
                if now != flag.exists() {
                    let _ = if now { fs::write(&flag, "") } else { fs::remove_file(&flag) };
                }
                #[cfg(windows)]
                if let WindowEvent::Focused(active) = event {
                    use wry::{MemoryUsageLevel, WebViewExtWindows};
                    let _ = webview.set_memory_usage_level(if active { MemoryUsageLevel::Normal } else { MemoryUsageLevel::Low });
                }
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                api.quit();
                *flow = ControlFlow::Exit;
            }
            _ => {}
        }
    })
}

fn open_link(url: &str) {
    if browser::check_url(url).is_ok() {
        desktop::open_link(url);
    }
}

fn icon(root: &Path) -> Option<Icon> {
    #[cfg(windows)]
    {
        use tao::platform::windows::IconExtWindows;
        Icon::from_path(root.join("docs").join("icon.ico"), None).ok()
    }
    #[cfg(not(windows))]
    {
        let _ = root;  // macOS and Linux take the icon from the launcher
        None
    }
}

/// Without this menu, macOS would not know the keys for copy and paste.
#[cfg(target_os = "macos")]
fn edit_menu() -> (muda::Menu, muda::Submenu) {
    use muda::{Menu, PredefinedMenuItem as Item, Submenu};
    let app = Submenu::with_items(desktop::TITLE, true, &[&Item::hide(None), &Item::separator(), &Item::quit(None)]).unwrap();
    let edit = Submenu::with_items("Edit", true, &[&Item::undo(None), &Item::redo(None), &Item::separator(), &Item::cut(None),
        &Item::copy(None), &Item::paste(None), &Item::select_all(None)]).unwrap();
    let menu = Menu::with_items(&[&app, &edit]).unwrap();
    menu.init_for_nsapp();
    (menu, edit)
}

/// For the tests: a picture of the screen, to look at the result on systems we do not have here.
fn screenshot() {
    let Some(target) = std::env::var_os("HANAAKARI_SCREENSHOT") else { return };
    let (program, args): (_, &[&str]) = if cfg!(target_os = "macos") { ("screencapture", &["-x"]) } else { ("import", &["-window", "root"]) };
    let _ = std::process::Command::new(program).args(args).arg(target).status();
}
