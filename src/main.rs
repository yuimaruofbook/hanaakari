#![windows_subsystem = "windows"]

fn main() {
    // The folder of the app: the program lies in it, or below it when it was built here.
    let program = std::env::current_exe().expect("no path to this program");
    let root = program.ancestors().find(|folder| folder.join("engine.py").exists()).expect("engine.py is missing");
    hanaakari::run(root.to_path_buf(), None)
}
