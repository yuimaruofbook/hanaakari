//! The few things that differ between Windows, macOS and Linux.
use std::process::Command;

pub const TITLE: &str = "花明かり";

/// Windows would open a console window for each program that is started.
pub fn quiet(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

#[cfg(windows)]
mod system {
    use std::ptr::{null, null_mut};

    use tao::platform::windows::WindowExtWindows;
    use tao::window::Window;
    use windows_sys::Win32::Graphics::Dwm::{DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR, DwmSetWindowAttribute};
    use windows_sys::Win32::UI::Shell::{SetCurrentProcessExplicitAppUserModelID, ShellExecuteW};
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowW, IsIconic, SW_RESTORE, SW_SHOWNORMAL, SetForegroundWindow, ShowWindow};

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    /// The shortcuts carry this name too, so the taskbar treats window and icon as one app.
    pub fn claim_taskbar_icon() {
        unsafe { SetCurrentProcessExplicitAppUserModelID(wide("yuimaruofbook.hanaakari").as_ptr()) };
    }

    /// Bring the window of the running app to the front.
    pub fn show_running() {
        unsafe {
            let window = FindWindowW(null(), wide(super::TITLE).as_ptr());
            if !window.is_null() {
                if IsIconic(window) != 0 {
                    ShowWindow(window, SW_RESTORE);
                }
                SetForegroundWindow(window);
            }
        }
    }

    /// Colour the title bar like the page: Windows 11 only.
    pub fn color_caption(window: &Window, background: &str, text: &str) {
        for (attribute, colour) in [(DWMWA_CAPTION_COLOR, background), (DWMWA_TEXT_COLOR, text)] {
            if let Ok(rgb) = u32::from_str_radix(colour.trim_start_matches('#'), 16) {
                let bgr = (rgb & 0xff) << 16 | rgb & 0xff00 | rgb >> 16;
                unsafe { DwmSetWindowAttribute(window.hwnd() as _, attribute as u32, (&raw const bgr).cast(), 4) };
            }
        }
    }

    pub fn open_link(url: &str) {
        unsafe { ShellExecuteW(null_mut(), wide("open").as_ptr(), wide(url).as_ptr(), null(), null(), SW_SHOWNORMAL) };
    }
}

#[cfg(not(windows))]
mod system {
    use tao::window::Window;

    pub fn claim_taskbar_icon() {}
    pub fn show_running() {}
    pub fn color_caption(_: &Window, _: &str, _: &str) {}
    pub fn open_link(url: &str) {
        let program = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        let _ = std::process::Command::new(program).arg(url).spawn();
    }
}

pub use system::*;
