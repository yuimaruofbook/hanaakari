//! Drives the real window on this system, with a small stand-in for the model: `cargo test`. The steps are in window.js.
use std::time::Duration;
use std::{env, fs, process, thread};

fn main() {
    thread::spawn(|| {
        thread::sleep(Duration::from_secs(90));
        println!("timed out");
        process::exit(1);
    });
    let root = env::temp_dir().join(format!("hanaakari-window-{}", process::id()));
    let work = root.join("作業");
    fs::create_dir_all(&work).unwrap();
    fs::create_dir_all(root.join("prompts")).unwrap();
    fs::write(root.join("AGENTS.md"), "Rules").unwrap();
    fs::write(root.join("prompts").join("greet.md"), "こんにちは {{名前}}!").unwrap();
    let work = work.display().to_string();
    hanaakari::run(root, Some(format!("localStorage.setItem(\"lang\", \"ja\"); window.WORK = {work:?}; window.WINDOWS = {};\n{}", cfg!(windows), include_str!("window.js"))))
}
